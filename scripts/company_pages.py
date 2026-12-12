"""A page per company and language: how many postings it has open, and where
they are. Never the postings.

A posting is its employer's, and one copied here invites a complaint (the
maintainer, 2026-12-10), so a page gives counts only (the total, by place, by
role), a link to the employer's own job board and the link to the MCP. A
company gets a page from MIN_POSTINGS postings up: under that there is nothing
to count. site.py builds them with `--companies`, once scripts/jobs.mjs has
written the index, and owns the head, as it does for landing.py.
"""

from __future__ import annotations

import collections
import html
import urllib.parse

import landing
import lib

MIN_POSTINGS = 5
# The folders of the company pages the site had until 2026-11: search engines
# still hold those addresses.
FOLDER = {"es": "empresas", "en": "companies"}
# The roles a page names. The rest are counted together.
TOP_ROLES = 5
# ATSs that serve every customer's postings from one host of their own: the
# host alone is nobody's board.
SHARED_HOSTS = {"sfclassic"}

# {name} is the company and {n} its postings. **Two asterisks** put words in the blue.
TEXT = {
    "es": {
        "title": "Trabajar en {name}: ofertas de empleo abiertas hoy · Spanish Top Tech Companies",
        "description": ("{name} tiene {n} ofertas abiertas en España o en remoto. Tu agente te las enseña y aplica "
                        "por ti con tu sí. Gratis, sin registro."),
        "h1": "Ofertas de trabajo en **{name}**",
        "sub": "Tu agente te las enseña y aplica por ti. **Gratis.**",
        "board": "Ver el portal de {name}",
        "open": "ofertas abiertas hoy", "remote": "en remoto", "in": "en {place}",
        "what": ("Qué tiene abierto", "Contadas hoy en su portal de empleo. Las ofertas están allí."),
        "other": "Otros roles",
    },
    "en": {
        "title": "Jobs at {name} in Spain: openings today · Spanish Top Tech Companies",
        "description": ("{name} has {n} open postings in Spain or remote. Your agent shows them to you and applies "
                        "with your yes. Free, no sign-up."),
        "h1": "Jobs at **{name}** in Spain",
        "sub": "Your agent shows them to you and applies for you. **Free.**",
        "board": "See {name}'s job board",
        "open": "open postings today", "remote": "remote", "in": "in {place}",
        "what": ("What it has open", "Counted today on its own job board. The postings are there."),
        "other": "Other roles",
    },
}


def board(entry, postings: list[dict]) -> str | None:
    """Where the company's postings are: the careers page set by hand in
    data/careers.json, else its board at the ATS, else the site its postings
    are on. None when that site is the ATS's own."""
    if isinstance(entry, str):
        return entry
    ats, name = collections.Counter(tuple(p["id"].split(":")[:2]) for p in postings).most_common(1)[0][0]
    if ats in lib.BOARD_URLS:
        return lib.BOARD_URLS[ats].format(name)
    tenant = name.split("/")
    if ats == "workday" and len(tenant) == 3:   # tenant/wd3/site
        return f"https://{tenant[0]}.{tenant[1]}.myworkdayjobs.com/{tenant[2]}"
    hosts = collections.Counter(urllib.parse.urlsplit(p.get("url") or "").netloc for p in postings)
    host = hosts.most_common(1)[0][0]
    return f"https://{host}/" if host and ats not in SHARED_HOSTS else None


def companies(jobs: list[dict], careers: dict) -> list[dict]:
    """The companies with a page, the one with most postings first: a name, a
    slug, the counts and the job board each. `jobs` is jobs.json's list and
    `careers` data/careers.json. Nothing of any one posting comes out."""
    groups = collections.defaultdict(list)
    for job in jobs:
        # A company the site has no salaries for has no slug in the index.
        # A shared posting counts once on each brand's page, once in the global index.
        seen = set()
        for brand in [job, *job.get("aliases", [])]:
            slug = brand.get("slug") or lib.slugify(brand["company"])
            if slug not in seen:
                groups[slug].append(job if brand is job else {**job, **brand})
                seen.add(slug)
    count = lambda values: collections.Counter(values).most_common()
    out = [{"slug": slug, "name": count(p["company"] for p in mine)[0][0], "total": len(mine),
            "remote": sum(p.get("workplace") == "remote" for p in mine),
            "places": count(code for p in mine for code in p.get("regions") or []),
            # A posting counts under its first role, so the rows never add up to more than the total.
            "roles": count(role for p in mine for role in (p.get("roles") or [])[:1]),
            "board": board(careers.get(slug), mine)}
           for slug, mine in groups.items() if slug and len(mine) >= MIN_POSTINGS]
    return sorted(out, key=lambda c: (-c["total"], c["slug"]))


def path(lang: str, slug: str) -> str:
    return f"/{lang}/{FOLDER[lang]}/{slug}/"


def title(lang: str, company: dict) -> str:
    return TEXT[lang]["title"].format(name=company["name"])


def page(lang: str, company: dict, *, roles: dict[str, str], regions: dict[str, dict], head: str,
         version: str) -> str:
    """One of companies()' entries as a page. `roles` maps a role's slug to
    its name and `regions` a region's code to its name in each language, both
    as data.json has them; `head` and `version` are landing.shell()'s."""
    t, e = TEXT[lang], html.escape
    name, total = e(company["name"]), company["total"]
    n = lambda k: landing.grouped(k, lang)
    # Three figures at most: the total, the remote ones when there are any, then the places.
    figures = [(total, t["open"])] + ([(company["remote"], t["remote"])] if company["remote"] else [])
    figures += [(k, t["in"].format(place=regions[code][lang])) for code, k in company["places"] if code in regions]
    stats = "".join(f"<div><b>{n(k)}</b><span>{e(label)}</span></div>" for k, label in figures[:3])
    link = (f'<a class="btn2" href="{e(company["board"])}" target="_blank" rel="noopener" data-track="board">'
            f'{e(t["board"]).replace("{name}", name)}</a>') if company["board"] else ""
    header = f"""  <div class="scene" data-scene></div>
  <h1>{landing.ink(t['h1']).replace("{name}", name)}</h1>
  <p class="sub">{landing.ink(t['sub'])}</p>
  <div class="btns{'' if link else ' solo'}">{landing.cta(lang)}{link}</div>
  <div class="stats">{stats}</div>"""
    named = [(roles[slug], k) for slug, k in company["roles"] if slug in roles][:TOP_ROLES]
    rest = total - sum(k for _, k in named)
    rows = "".join(f"<li><span>{e(label)}</span><b>{n(k)}</b></li>"
                   for label, k in named + ([(t["other"], rest)] if rest else []))
    # With no role known there is one row, the total again: the section is left out.
    what = f"""
<section class="block">
  <h2>{e(t['what'][0])}</h2><p>{e(t['what'][1])}</p>
  <ul class="rows">{rows}</ul>
</section>""" if named else ""
    return landing.shell(
        lang, title=title(lang, company), share=title(lang, company),
        description=t["description"].format(name=company["name"], n=n(total)), head=head, version=version,
        paths={code: path(code, company["slug"]) for code in ("es", "en")},
        header=header, sections=landing.connect(lang) + what)
