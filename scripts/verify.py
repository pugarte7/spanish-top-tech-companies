#!/usr/bin/env python3
"""The website and LinkedIn page of unverified companies, from an outside agent.

    python3 scripts/verify.py open [--limit N] [--dry-run]
    python3 scripts/verify.py collect [--dry-run] [--closing FILE]
    python3 scripts/verify.py close FILE
    python3 scripts/verify.py check ANSWER.json

A company with neither a LinkedIn page nor a website is unverified
(lib.verified()) and nothing of it is published; scripts/review.py lists them
for the maintainer. This asks an outside agent to find them, through issues
in the private repo. The contract is instinct/verify/: brief.md and
schema.json. `open` files issues labelled `verify` there with the unverified
companies of the CSV. The agent can comment but not label, so `collect` reads
every open `verify` issue for the last answer by ANSWERER: a JSON block, or a
NEEDS_HUMAN line. No answer yet leaves the issue as it is. What passes is
typed into the CSV, the website and the LinkedIn page, in the fields that are
empty only: a value on file is never overwritten. The rest goes back in a
comment with `needs-human`, and the issue stays open until every company it
asked about is settled. `close` closes the stored issues once verify.yml has
pushed the CSV, so a failed push leaves them open to be stored again.

A company the agent could not find is noted in data/verify.json with the
date and asked again after RECHECK_DAYS. The company shows on the site from
the next refresh. The log shows counts only.
"""
from __future__ import annotations

import collections
import datetime as dt
import json
import pathlib
import re
import subprocess
import sys
import time
import urllib.parse

import lib
import review

PRIVATE_REPO = "pugarte7/spanish-top-tech-companies-data"
INSTINCT = lib.ROOT / "instinct" / "verify"
SCHEMA = INSTINCT / "schema.json"
BRIEF = "https://github.com/pugarte7/spanish-top-tech-companies/blob/main/instinct/verify/brief.md"
NONE = lib.ROOT / "data" / "verify.json"
LABEL = "verify"
LABELS = {LABEL: "5319e7", "needs-human": "d93f0b"}
# Companies in one issue: one issue each was more than the agent could take.
PER_ISSUE = 50
LIMIT = 2            # issues opened in one run
# The agent sees the private repo's newest 100 issues and no more: with more
# than that open, the oldest would never be answered.
OPEN_MAX = 80
RECHECK_DAYS = 180
# The account the agent comments with. verify.yml's token is this account's
# too, so this script's own comments carry MARK to tell them apart. Issues
# already open carry this text: under another, their answers would be read
# again.
ANSWERER = "pugarte7"
MARK = "<!-- enrich.py -->"
NEEDS_HUMAN = re.compile(r"^\s*NEEDS_HUMAN\b", re.M)
# Hosts that are someone else's page about the company, not its own site.
NOT_ITS_OWN = re.compile(r"(^|\.)(linkedin|levels|glassdoor|indeed|infojobs|crunchbase|facebook|x|twitter|"
                         r"instagram|wikipedia|github|google|einforma|empresite|axesor|infoempresa)\.[a-z.]+$")


# --- The answer's shape ----------------------------------------------------------

def _type_ok(value, kind: str) -> bool:
    return {"null": value is None, "string": isinstance(value, str), "object": isinstance(value, dict),
            "array": isinstance(value, list)}[kind]


def schema_errors(value, schema: dict, at: str = "$") -> list[str]:
    """The JSON Schema keywords schema.json uses, and no more: a dependency
    for a handful of keywords is not worth it in CI."""
    errors: list[str] = []
    if "type" in schema:
        kinds = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_type_ok(value, k) for k in kinds):
            return [f"{at}: expected {' or '.join(kinds)}"]
    if isinstance(value, str):
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append(f"{at}: does not match {schema['pattern']}")
        if schema.get("format") == "uri" and not re.match(r"https?://\S+$", value):
            errors.append(f"{at}: not a URL")
    if isinstance(value, dict):
        for name in schema.get("required", []):
            if name not in value:
                errors.append(f"{at}: missing {name}")
        props = schema.get("properties", {})
        for name, item in value.items():
            if name in props:
                errors += schema_errors(item, props[name], f"{at}.{name}")
            elif schema.get("additionalProperties") is False:
                errors.append(f"{at}: unexpected {name}")
    if isinstance(value, list):
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append(f"{at}: more than {schema['maxItems']} items")
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"{at}: fewer than {schema['minItems']} items")
        for i, item in enumerate(value):
            errors += schema_errors(item, schema.get("items", {}), f"{at}[{i}]")
    return errors


def json_block(text: str):
    """The last ```json block of a text that parses, or None. A block left
    open at the end of the text counts: the agent has sent one."""
    for block in reversed(re.findall(r"```json\s*\n(.*?)(?:```|\Z)", text or "", re.S)):
        try:
            return json.loads(block)
        except json.JSONDecodeError:
            continue
    try:
        # The agent sometimes leaves the fence out: a comment that is JSON itself.
        return json.loads(text) if (text or "").lstrip().startswith("{") else None
    except json.JSONDecodeError:
        return None


def answers(body: str) -> bool:
    return "```json" in body or body.lstrip().startswith("{")


def merged(answers: list):
    """Several answers as one, oldest first: the agent splits a long answer
    over comments. A slug answered twice keeps the newest item."""
    if len(answers) == 1 or not all(isinstance(a, dict) for a in answers):
        return answers[-1]
    out: dict = {}
    for answer in answers:
        for name, value in answer.items():
            if not (isinstance(value, list) and isinstance(out.get(name), list)):
                out[name] = value
                continue
            slug = lambda item: item.get("slug") if isinstance(item, dict) else item
            fresh = {slug(item) for item in value}
            out[name] = [item for item in out[name] if slug(item) not in fresh] + value
    return out


def reply(comments: list[dict]) -> tuple[str, object]:
    """What an issue's comments hold, read from the newest by ANSWERER:
    ("handled", None) when this script spoke after the last answer,
    ("needs-human", None), ("answer", the JSON or None if it does not parse),
    or ("pending", None) with no answer yet. The answer is every JSON block
    since this script last spoke, merged. Other accounts' comments, and
    ANSWERER's without a JSON block, are passed over."""
    found: list = []
    for c in reversed(comments):
        if (c.get("author") or {}).get("login") != ANSWERER:
            continue
        body = c.get("body") or ""
        if MARK in body:
            if found:
                break
            return "handled", None
        if NEEDS_HUMAN.search(body) and not found:
            return "needs-human", None
        if answers(body):
            found.insert(0, json_block(body))
    if not found:
        return "pending", None
    return "answer", None if found[-1] is None else merged([a for a in found if a is not None])


def read_json(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write_json(path, value, indent) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=indent) + "\n", encoding="utf-8")


# --- Issues ----------------------------------------------------------------------

# Seconds to wait when GitHub says issues are coming too fast, try after try.
TOO_FAST = (60, 180, 600)


def gh(*args: str, input: str | None = None) -> str:
    """gh's output. Its own words go to the log when it fails: without them a
    failed run says only that gh failed."""
    creating = args[:2] == ("issue", "create")
    for wait in (*TOO_FAST, None):
        done = subprocess.run(["gh", *args], input=input, capture_output=True, text=True)
        if done.returncode == 0:
            if creating:
                time.sleep(2)       # GitHub asks for a second between the things one creates
            return done.stdout
        said = " ".join(done.stderr.split())[:300]
        if wait is None or not re.search(r"too quickly|rate limit|abuse", said, re.I):
            break
        print(f"gh: {said}; waiting {wait}s", file=sys.stderr)
        time.sleep(wait)
    print(f"gh {' '.join(args[:2])}: {said}", file=sys.stderr)
    raise subprocess.CalledProcessError(done.returncode, ["gh", *args[:2]], done.stdout, done.stderr)


def issues(label: str) -> list[dict]:
    out = gh("issue", "list", "-R", PRIVATE_REPO, "--label", label, "--state", "open", "--limit", "1000",
             "--json", "number,title,body")
    return json.loads(out)


def room() -> int:
    """How many more issues can be opened without passing OPEN_MAX, whatever their label."""
    out = gh("issue", "list", "-R", PRIVATE_REPO, "--state", "open", "--limit", "1000", "--json", "number")
    return max(0, OPEN_MAX - len(json.loads(out)))


def comments_of(number: int) -> list[dict]:
    return json.loads(gh("issue", "view", str(number), "-R", PRIVATE_REPO, "--json", "comments"))["comments"]


def note(number: int, text: str, label: str | None = None) -> None:
    gh("issue", "comment", str(number), "-R", PRIVATE_REPO, "--body-file", "-", input=f"{MARK}\n{text}")
    if label:
        gh("issue", "edit", str(number), "-R", PRIVATE_REPO, "--add-label", label)


# --- The unverified companies ------------------------------------------------------

def key(company: dict) -> str:
    return company.get("levels_slug") or lib.slugify(company["company"])


def read_none() -> dict:
    return read_json(NONE, {}).get("none", {})


def wanted(companies: list[dict], none: dict, today: dt.date) -> list[dict]:
    """The unverified companies not asked about lately, most salaries first."""
    out = []
    for company in review.unverified(companies):
        when = none.get(key(company))
        if when and (today - dt.date.fromisoformat(when)).days < RECHECK_DAYS:
            continue
        entries = company["entries"]
        top = lambda column: [v for v, _ in collections.Counter(
            e.get(column) for e in entries if e.get(column)).most_common(3)]
        slug = company.get("levels_slug")
        out.append({"slug": key(company), "name": company["company"],
                    "levels": f"https://www.levels.fyi/companies/{slug}/salaries" if slug else None,
                    "roles": top("role"), "cities": top("city"), "salaries": len(entries)})
    return out


def item_errors(item: dict, asked: dict[str, dict]) -> list[str]:
    """What is wrong with one company's item, beyond schema.json."""
    if item["slug"] not in asked:
        return ["the issue did not ask about it"]
    errors = []
    if (item["website"] or item["linkedin"]) and not item["evidence"]:
        errors.append("a website or LinkedIn page with no evidence")
    if not (item["website"] or item["linkedin"] or item["notes"]):
        errors.append("nothing found and no notes saying why")
    host = (urllib.parse.urlparse(item["website"] or "").hostname or "").lower()
    if item["website"] and (not host or NOT_ITS_OWN.search(host)):
        errors.append("website is not the company's own site")
    return errors


def sort_answer(answer, asked: dict[str, dict]) -> tuple[dict, list[str], list[str]]:
    """(slug to the fields found, slugs with nothing found, what is wrong) of one answer."""
    errors = schema_errors(answer, json.loads(SCHEMA.read_text(encoding="utf-8")))
    if errors:
        return {}, [], errors
    good, none, bad = {}, [], []
    for item in answer["companies"]:
        wrong = item_errors(item, asked)
        if wrong:
            bad += [f"{item['slug']}: {w}" for w in wrong]
        elif item["website"] or item["linkedin"]:
            good[item["slug"]] = {"website": item["website"], "linkedin_url": item["linkedin"]}
        else:
            none.append(item["slug"])
    return good, none, bad


def issue_body(companies: list[dict]) -> str:
    asked = json.dumps({"companies": companies}, ensure_ascii=False, indent=2)
    return (f"Instructions: {BRIEF}\n\nAnswer with one comment by {ANSWERER} holding one JSON "
            f"block that follows instinct/verify/schema.json, with one item per company below. To correct "
            f"an answer, comment again with the items to replace.\n\n"
            f"```json\n{asked}\n```\n")


def asked_in(issue: dict) -> dict[str, dict]:
    block = json_block(issue["body"])
    companies = block.get("companies", []) if isinstance(block, dict) else []
    return {c["slug"]: c for c in companies if isinstance(c, dict) and c.get("slug")}


def open_issues(limit: int, dry: bool) -> int:
    todo = wanted(lib.load_companies(), read_none(), dt.date.today())
    asked: set[str] = set()
    if not dry:
        for name, color in LABELS.items():
            gh("label", "create", name, "-R", PRIVATE_REPO, "--color", color, "--force")
        for issue in issues(LABEL):
            asked |= set(asked_in(issue))
    todo = [c for c in todo if c["slug"] not in asked]
    if not dry:
        limit = min(limit, room())
    opened = 0
    for start in range(0, len(todo), PER_ISSUE):
        if opened >= limit:
            break
        batch = todo[start:start + PER_ISSUE]
        if not dry:
            gh("issue", "create", "-R", PRIVATE_REPO, "--title",
               f"Find {len(batch)} companies ({batch[0]['slug']} to {batch[-1]['slug']})",
               "--label", LABEL, "--body-file", "-", input=issue_body(batch))
        opened += 1
    print(f"{len(todo)} companies to verify, {len(asked)} already asked, {opened} issues opened")
    return 0


def collect(dry: bool, closing: str | None) -> int:
    companies = lib.load_companies()
    by_key = {key(c): c for c in companies}
    none = read_none()
    today = dt.date.today().isoformat()
    found = unfound = rejected = pending = 0
    to_close = []

    def store(good: dict, nothing: list[str]) -> None:
        nonlocal found, unfound
        for slug, fields in good.items():
            company = by_key.get(slug)
            if company is None:
                continue
            before = lib.verified(company)
            for column, value in fields.items():
                if value and company.get(column) in (None, "", "-"):
                    company[column] = value
            found += not before and lib.verified(company)
            none.pop(slug, None)
        for slug in nothing:
            unfound += slug not in none
            none[slug] = today

    def settled(slug: str) -> bool:
        company = by_key.get(slug)
        return slug in none or company is None or lib.verified(company)

    for issue in issues(LABEL):
        asked = asked_in(issue)
        state, answer = reply(comments_of(issue["number"]))
        if state in ("pending", "handled"):
            pending += state == "pending"
            continue
        if state == "needs-human":
            if not dry:
                note(issue["number"], "Left for a human.", "needs-human")
            continue
        good, nothing, bad = ({}, [], ["the JSON block does not parse"]) if answer is None \
            else sort_answer(answer, asked)
        store(good, nothing)
        missing = [s for s in asked if not settled(s)]
        if bad or missing:
            rejected += 1
            lines = [f"- {e}" for e in bad[:40]] + [f"- {s}: no answer" for s in missing[:40]]
            if not dry:
                note(issue["number"], f"{len(good)} found. Not stored:\n\n" + "\n".join(lines), "needs-human")
        else:
            to_close.append({"number": issue["number"],
                             "text": f"Stored: {len(good)} companies found, {len(nothing)} not found."})

    if not dry:
        if found:
            lib.save_companies(companies)
        if found or unfound:
            write_json(NONE, {
                "as_of": today,
                "note": "Unverified companies an outside agent looked for and could not find "
                        "(instinct/verify), with the date, so they are not asked about again at once.",
                "none": dict(sorted(none.items()))}, 0)
        if closing:
            write_json(pathlib.Path(closing), to_close, 0)
    print(f"{found} companies verified, {unfound} not found, {rejected} answers sent back, "
          f"{pending} issues not answered yet")
    return 0


def close(path: str) -> int:
    """Closes the issues collect stored, once verify.yml has saved the CSV."""
    done = read_json(pathlib.Path(path), [])
    for item in done:
        gh("issue", "close", str(item["number"]), "-R", PRIVATE_REPO, "--comment", f"{MARK}\n{item['text']}")
    print(f"{len(done)} issues closed")
    return 0


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[0] == "check":
        answer = json.loads(open(argv[1], encoding="utf-8").read())
        errors = schema_errors(answer, json.loads(SCHEMA.read_text(encoding="utf-8")))
        print("\n".join(errors) or "valid")
        return 1 if errors else 0
    dry = "--dry-run" in argv
    if argv[:1] == ["open"]:
        return open_issues(int(argv[argv.index("--limit") + 1]) if "--limit" in argv else LIMIT, dry)
    if argv[:1] == ["collect"]:
        return collect(dry, argv[argv.index("--closing") + 1] if "--closing" in argv else None)
    if len(argv) >= 2 and argv[0] == "close":
        return close(argv[1])
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
