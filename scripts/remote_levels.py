#!/usr/bin/env python3
"""Decide which of remote_boards.mjs's candidates join the daily crawl.

    node scripts/remote_boards.mjs && python3 scripts/remote_levels.py

A board with postings open to Spain (an office or hybrid job in Spain, or
remote work naming Spain or Europe) is kept when one of them is in a
technical role (remote_boards.mjs's TECH_ROLES) or states its pay, or when
Levels.fyi knows its employer as the site asks of its own companies:
lib.MIN_GLOBAL submissions anywhere and one of them in Spain. One that states
pay is kept without asking Levels.fyi; one with a technical posting is kept
whatever Levels.fyi answers. It is written
to data/remote-boards.json, which site.py adds to the boards scripts/jobs.mjs
crawls every day, every posting of it open to Spain; the rest go to
data/remote-boards-none.json with the day, and are not asked about again for
RECHECK_DAYS.

A board's name is not an employer's: "bask-health-1", "aecom2". The name kept
is the one the ATS publishes for the board (published_name()), when it reads
like the board's own, else the board's words.

A board employer_sites.mjs read off an employer's website comes with the
directory that names the employer (`from`) and, when the board is its own,
its name and website. A tech company the directory vouches for (`vetted`) is
kept with any posting open to Spain; any other only with a technical one: the
employers pay alone added were restaurants, a supermarket and a fruit exporter.

Levels.fyi has no open search, so its slug is guessed from the board's name,
and a guess can land on another company of the same name: Ashby's "paradox"
is a French firm, Levels.fyi's Paradox an American one. A match counts only
when the board's postings mention the domain Levels.fyi has for the company,
or the board is named after that domain.

Both files take hand edits, which no run undoes: an entry with "via": "hand"
or "via": "radar" in remote-boards.json stays whatever Levels.fyi says, and
"no" instead of a day in remote-boards-none.json strikes a board off for
good: a recruiter's or
an aggregator's board, whose postings are other employers'.
"""
from __future__ import annotations

import argparse
import datetime
import json
import pathlib
import re
import html
import sys
import time
import urllib.parse
import urllib.request

import fetch_spain as fs
import lib

ROOT = pathlib.Path(__file__).resolve().parent.parent
KEPT = ROOT / "data" / "remote-boards.json"
NONE = ROOT / "data" / "remote-boards-none.json"
CANDIDATES = ROOT / ".cache" / "remote" / "candidates.json"

RECHECK_DAYS = 90
# Boards Levels.fyi is asked about in one run, four requests or so each: the
# rest wait for the next. It is the account the salaries come through.
MAX_ASKED = 60
# A board that has shown no posting open to Spain for this long, or none
# stating pay when that is why it is here, leaves the crawl.
DROP_DAYS = 45
# Asked about when engineers alone do not reach MIN_GLOBAL: the site sums
# every role, and the API answers one job family at a time.
OTHER_ROLES = fs.COMMON_ROLES[1:]
AFFIXES = re.compile(r"^(try|get|join|go|use|hello)-?|-?(hq|inc|careers|jobs|ai|io|app|labs|tech|group|gmbh)$")
GENERIC = {"www", "careers", "jobs", "global", "corporate", "group", "en", "es"}


def key(entry: dict) -> str:
    return f"{entry['ats']}:{str(entry['board']).lower()}"


def flat(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def board_name(board: str) -> str:
    """The employer's part of a board: some ATS's is a host name."""
    name = board.lower().split("/")[0]
    for suffix in (".teamtailor.com", ".pinpointhq.com", ".factorial.com"):
        name = name.removesuffix(suffix)
    return name


def guesses(board: str) -> list[str]:
    name = board_name(board).split(".")[0]
    tries = [name, AFFIXES.sub("", name), name.replace("-", ""),
             re.sub(r"(labs|ai|health|security)$", r"-\1", name)]
    return [g for g in dict.fromkeys(tries) if len(g) > 1]


def owns(board: str, domain: str | None, hosts: list[str]) -> bool:
    """Whether the company Levels.fyi has at `domain` is this board's."""
    if not domain:
        return False
    domain = domain.lower().removeprefix("www.")
    if any(h == domain or h.endswith("." + domain) for h in hosts):
        return True
    name = board_name(board)
    if "." in name:
        return name == domain
    labels = [label for label in domain.split(".")[:-1] if label not in GENERIC]
    return bool(labels) and flat(labels[-1]) == flat(name)


def ask(bearer: str, slug: str, role: str, delay: float, spain: bool = False) -> dict | None:
    """Levels.fyi's count for a slug and role anywhere, or in Spain, with the
    company's name and domain (its logo's). None when the answer could not be
    read."""
    query = urllib.parse.urlencode([
        ("companySlug", slug), ("jobFamilySlug", role),
        *([("countryIds[0]", fs.SPAIN_COUNTRY_ID)] if spain else []), ("offset", 0), ("limit", 5),
        ("sortBy", "offer_date"), ("sortOrder", "DESC")])
    body = fs.get(f"{fs.API}?{query}", delay,
                  headers=fs._api_headers(bearer, f"{fs.BASE}/companies/{slug}/salaries/{role}"))
    if body is None:
        return None
    try:
        data = json.loads(body)
        if isinstance(data, dict) and "payload" in data:
            data = fs.decrypt(data["payload"])
        rows = data["rows"]
        info = (rows[0].get("companyInfo") or {}) if rows else {}
        logo = re.search(r"logo\.dev/([^?/]+)", info.get("icon") or "")
        return {"total": max(int(data.get("total") or 0), len(rows)), "name": info.get("name"),
                "slug": info.get("slug") or slug, "domain": logo.group(1).lower() if logo else None}
    except Exception:  # an unreadable answer judges nothing
        return None


def in_spain(bearer: str, slug: str, delay: float) -> bool | None:
    """Whether Levels.fyi has a submission in Spain for the company, in the
    roles the count is made over. None when an answer could not be read."""
    for role in ("software-engineer", *OTHER_ROLES):
        found = ask(bearer, slug, role, delay, spain=True)
        if found is None:
            return None
        if found["total"]:
            return True
    return False


def on_levels(bearer: str, candidate: dict, delay: float) -> dict | None:
    """The Levels.fyi company behind a board with MIN_GLOBAL submissions, one
    of them in Spain, {} when there is none, None when Levels.fyi could not
    be read."""
    unread = False
    for slug in guesses(candidate["board"]):
        found = ask(bearer, slug, "software-engineer", delay)
        if found is None:
            unread = True
            continue
        if not found["total"] or not owns(candidate["board"], found["domain"], candidate.get("hosts", [])):
            continue
        total = found["total"]
        for role in OTHER_ROLES:
            if total >= lib.MIN_GLOBAL:
                break
            more = ask(bearer, found["slug"], role, delay)
            if more is None:
                unread = True
                break
            total += more["total"]
        if total >= lib.MIN_GLOBAL:
            here = in_spain(bearer, found["slug"], delay)
            if here:
                return found
            unread = unread or here is None
    return None if unread else {}


def pretty(board: str) -> str:
    return " ".join(w.capitalize() for w in re.split(r"[-_.]+", board_name(board).split(".")[0]) if w)


# Where an ATS gives a board's employer by name: a field of its public API.
NAME_APIS = {
    "greenhouse": ("https://boards-api.greenhouse.io/v1/boards/{}", lambda d: d.get("name")),
    "workable": ("https://apply.workable.com/api/v1/widget/accounts/{}", lambda d: d.get("name")),
    "smartrecruiters": ("https://api.smartrecruiters.com/v1/companies/{}/postings?limit=1",
                        lambda d: d["content"][0]["company"]["name"]),
}
# What a board wraps its employer's name in: "Jobs at Alpaca", "Call Center
# Jobs bei Avedo", "Trabajos en Kaleidos", "Join the Kevel Team!", "Trading212
# Jobs", "Bertelsmann-Jobs", "INVENSITY Stellenportal".
WRAPPED = [re.compile(p, re.I) for p in (
    r"^(?:.*\bjobs|careers|trabajos|empleos?|emplois) (?:at|bei|en|chez) (.+)$",
    r"^join the (.+?) team!?$",
    r"^(.+?)[ -](?:jobs|careers|stellenportal)$")]
# "Wiz, Inc.", "Drees & Sommer SE", "Campmany Abogados, SLP": the company's legal form.
LEGAL = re.compile(r",?\s+(?:inc|llc|l\.l\.c|ltd|limited|gmbh|ag|se|plc|corp|s\.?l\.?[pu]?|s\.?a\.?u?|b\.?v)\.?$", re.I)
NAME_UA = "spanishtoptechcompanies-boards/1 (+https://spanishtoptechcompanies.com; names the employer of a job board)"
# Seconds before asking: Workable refuses anything faster (see remote_boards.mjs).
NAME_PAUSE = {"workable": 2.5}


def plain_name(text: str | None) -> str | None:
    """A published name without what is not the name: the page's tagline
    ("Hostaway Careers | 100% Remote Roles"), the ATS's wrapping and the
    legal form. None for an address, which is a redirect's title."""
    text = " ".join(str(text or "").split())
    text = re.split(r"\s+[|–—·-]\s+", text)[0]
    if not text or "://" in text:
        return None
    for wrapped in WRAPPED:
        found = wrapped.match(text)
        if found:
            text = found.group(1).strip()
            break
    return LEGAL.sub("", text).strip() or None


def title_name(page: str) -> str | None:
    """The employer a board's page names: its og:site_name, else its title."""
    site = (re.search(r'property="og:site_name"\s+content="([^"]+)"', page, re.I)
            or re.search(r'content="([^"]+)"\s+property="og:site_name"', page, re.I))
    title = re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S)
    return plain_name(html.unescape(site.group(1) if site else title.group(1) if title else ""))


def domain_word(web: str | None) -> str:
    """"acme" for https://www.acme.com and https://acme.co.uk."""
    host = urllib.parse.urlsplit(web or "").hostname or ""
    labels = [label for label in host.split(".")[:-1] if label not in GENERIC | {"co", "com", "org"}]
    return labels[-1] if labels else ""


def fits(name: str | None, board: str) -> bool:
    """Whether a published name reads like the board's own: one holds the
    other, or they start alike. "Careers", "Current Openings" and "Demo
    Datos" are what a page says when it does not name its employer."""
    a, b = flat(name or ""), flat(board_name(board).split(".")[0])
    if not a or not b or len(name or "") > 60:
        return False
    return a in b or b in a or a[:4] == b[:4]


def published_name(candidate: dict, pause: float = 0.3) -> str | None:
    """The employer's name as its ATS publishes it for the board, None when
    it publishes none that fits() the board or the employer's website, or
    cannot be read. A name picked by hand (`vetted`) is better than either."""
    if candidate.get("vetted") and candidate.get("name"):
        return candidate["name"]
    ats, board = candidate["ats"], candidate["board"]
    api = NAME_APIS.get(ats)
    address = api[0].format(board) if api else lib.board_address(candidate)
    if not address:
        return None
    time.sleep(NAME_PAUSE.get(ats, pause))
    try:
        request = urllib.request.Request(address, headers={"User-Agent": NAME_UA})
        with urllib.request.urlopen(request, timeout=20) as answer:
            body = answer.read(400_000).decode("utf-8", "replace")
        name = plain_name(api[1](json.loads(body))) if api else title_name(body)
    except Exception:  # a board that does not answer keeps its own words
        return None
    word = domain_word(candidate.get("web"))
    return name if fits(name, board) or (word and fits(name, word)) else None


def decide(candidates: dict, kept: dict, none: dict, today: str, lookup, named=None) -> dict:
    """Update `kept` and `none` in place from one run's candidates. `lookup`
    answers on_levels() for a candidate; it may raise fs.Blocked, which leaves
    the rest of the candidates as they were. `named` gives a new entry its
    name, published_name() in a run; a board's own words without it."""
    def name_of(candidate: dict) -> str:
        if candidate.get("second"):
            return candidate["name"]
        return (named(candidate) if named else None) or plain_name(candidate.get("name")) or pretty(candidate["board"])

    def way_in(candidate: dict) -> str | None:
        """What lets a candidate in without asking Levels.fyi."""
        if candidate.get("vetted"):
            return "vetted"
        if candidate.get("paid") and not candidate.get("from"):
            return "pay"
        return "tech" if candidate.get("tech") else None

    def entry(candidate: dict, name: str, **more) -> dict:
        kept_fields = ("query", "region", "country", "web", "levels", "second")
        return {"name": name, "ats": candidate["ats"], "board": candidate["board"],
                **{f: candidate[f] for f in kept_fields if candidate.get(f)}, **more, "seen": today}

    asked = 0
    report = {"seen": 0, "added": [], "dropped": [], "unread": 0, "blocked": False}
    day = lib.parse_date(today)
    for candidate in candidates.get("boards", []):
        k = key(candidate)
        if k in kept:
            # A board kept for its pay or its technical postings is seen
            # while it still shows either.
            if kept[k].get("via") not in ("pay", "tech") or candidate.get("paid") or candidate.get("tech"):
                kept[k]["seen"] = today
                report["seen"] += 1
            continue
        if none.get(k) == "no":
            continue
        checked = lib.parse_date(none.get(k))
        recent = bool(checked and (day - checked).days < RECHECK_DAYS)
        # Stated pay or the directory's word is enough: Levels.fyi is asked only about the rest.
        way = way_in(candidate)
        ask_levels = not recent and way not in ("pay", "vetted") and not candidate.get("second")
        found = None if ask_levels else {}
        if ask_levels and not report["blocked"] and asked < MAX_ASKED:
            asked += 1
            try:
                found = lookup(candidate)
            except fs.Blocked:
                report["blocked"] = True
                found = None
        if found:
            kept[k] = entry(candidate, found["name"] or name_of(candidate), levels=found["slug"], via="levels")
        elif way:
            # A technical posting is enough whatever Levels.fyi said, or
            # could not say.
            kept[k] = entry(candidate, name_of(candidate), via=way)
        elif found is None:
            report["unread"] += 1
            continue
        else:
            if not recent:
                none[k] = today
            continue
        none.pop(k, None)
        report["added"].append(kept[k]["name"])
    incomplete = set(candidates.get("incomplete", []))
    for k, entry in list(kept.items()):
        seen = lib.parse_date(entry.get("seen"))
        if (entry.get("via") not in ("hand", "radar") and entry["ats"] not in incomplete
                and seen and (day - seen).days > DROP_DAYS):
            report["dropped"].append(entry["name"])
            del kept[k]
    return report


def load(path: pathlib.Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except OSError:
        return {}


def dump(path: pathlib.Path, value: dict) -> None:
    lines = [f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in sorted(value.items())]
    path.write_text("{\n" + ",\n".join(lines) + "\n}\n", encoding="utf-8")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--candidates", type=pathlib.Path, default=CANDIDATES)
    parser.add_argument("--delay", type=float, default=3.0)
    args = parser.parse_args(argv)
    candidates = json.loads(args.candidates.read_text(encoding="utf-8"))
    kept, none = load(KEPT), load(NONE)
    today = datetime.date.today().isoformat()
    bearer = fs.token()
    if not bearer:
        print("No Levels.fyi login: only boards with a technical posting or stating pay can be added.")

    def lookup(candidate: dict):
        return on_levels(bearer, candidate, args.delay) if bearer else None

    report = decide(candidates, kept, none, today, lookup, published_name)
    dump(KEPT, kept)
    dump(NONE, none)
    print(f"{len(kept)} remote boards on file: {report['seen']} seen again, "
          f"{len(report['added'])} added, {len(report['dropped'])} dropped, "
          f"{report['unread']} not judged.")
    for label in ("added", "dropped"):
        if report[label]:
            print(f"  {label}: {', '.join(sorted(report[label]))}")
    if report["blocked"]:
        print("Levels.fyi refused the run; the rest wait for the next one.")
        return fs.EXIT_BLOCKED
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
