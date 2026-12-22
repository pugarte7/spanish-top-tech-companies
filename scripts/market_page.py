"""What is open today across the whole index, in counts: by role, skill,
region, level and language. Never a posting, as in company_pages.py.

The crawl rewrites it every day, so it is the page of the site that changes
daily. It links to no company page: those are on trial until 2027-01-07.
"""

from __future__ import annotations

import collections
import html

import blog
import landing

ROWS = 6
PATHS = {"es": "/es/mercado/", "en": "/en/market/"}
# The index's keywords worth a row, spelled as people write them. It also has
# industries and words such as "agile" that say little about a job.
SKILLS = {"python": "Python", "aws": "AWS", "sql": "SQL", "kubernetes": "Kubernetes", "azure": "Azure",
          "gcp": "Google Cloud", "java": "Java", "docker": "Docker", "terraform": "Terraform",
          "typescript": "TypeScript", "javascript": "JavaScript", "golang": "Go", "react": "React",
          "sap": "SAP", "salesforce": "Salesforce", "linux": "Linux", "postgresql": "PostgreSQL"}
LANGUAGES = {"english": ("Inglés", "English"), "spanish": ("Español", "Spanish"), "german": ("Alemán", "German"),
             "french": ("Francés", "French"), "italian": ("Italiano", "Italian"),
             "portuguese": ("Portugués", "Portuguese")}
LEVELS = {"intern": ("Prácticas", "Intern"), "junior": ("Junior", "Junior"), "mid": ("Intermedio", "Mid"),
          "senior": ("Senior", "Senior"), "staff": ("Staff", "Staff"), "lead": ("Lead", "Lead"),
          "head": ("Dirección", "Head")}
TEXT = {
    "es": {"title": "Ofertas de trabajo en empresas tech de España, recuento de hoy · Spanish Top Tech Companies",
           "description": "{n} ofertas abiertas en España o en remoto, contadas por rol, tecnología, comunidad, nivel e idioma. Se actualiza cada día.",
           "h1": "Qué trabajo hay **hoy** en las empresas tech de España",
           "sub": "Contado en los portales de las empresas el {date}.",
           "open": "ofertas abiertas", "remote": "en remoto", "companies": "empresas", "other": "Otros o sin identificar",
           "roles": ("Por rol", ""),
           "skills": ("Tecnologías que más piden", "Una oferta cuenta en cada tecnología que nombra."),
           "places": ("Por comunidad", "Una oferta con varias sedes cuenta en cada una."),
           "levels": ("Por nivel", "Solo las ofertas que lo indican."),
           "languages": ("Idiomas que nombran", "")},
    "en": {"title": "Jobs at tech companies in Spain, counted today · Spanish Top Tech Companies",
           "description": "{n} open jobs in Spain or remote, counted by role, technology, region, level and language. Updated daily.",
           "h1": "What tech companies in Spain are hiring for **today**",
           "sub": "Counted on the companies' own job boards on {date}.",
           "open": "open jobs", "remote": "remote", "companies": "companies", "other": "Other or not identified",
           "roles": ("By role", ""),
           "skills": ("Most requested technologies", "A job counts under each technology it names."),
           "places": ("By region", "A job with several offices counts under each."),
           "levels": ("By level", "Only the jobs that state it."),
           "languages": ("Languages they name", "")},
}


def count(jobs: list[dict]) -> dict:
    """The page's figures. Nothing of any one posting comes out."""
    tally = lambda values: collections.Counter(values).most_common()
    return {"total": len(jobs), "remote": sum(j.get("workplace") == "remote" for j in jobs),
            # The brands that share a posting count too, as in the home page's figure.
            "companies": len({b["company"] for j in jobs for b in [j, *j.get("aliases", [])]}),
            # Under its first role only, so the rows add up to the total.
            "roles": tally(r for j in jobs for r in (j.get("roles") or [])[:1]),
            "skills": tally(k for j in jobs for k in set(j.get("keywords") or []) if k in SKILLS),
            "places": tally(r for j in jobs for r in set(j.get("regions") or [])),
            "levels": tally(j["seniority"] for j in jobs if j.get("seniority") in LEVELS),
            "languages": tally(k for j in jobs for k in set(j.get("keywords") or []) if k in LANGUAGES)}


def description(lang: str, figures: dict) -> str:
    return TEXT[lang]["description"].format(n=landing.grouped(figures["total"], lang))


def page(lang: str, figures: dict, *, date: str, roles: dict[str, str], regions: dict[str, dict], head: str,
         version: str) -> str:
    """`date` is the index's day. `roles`, `regions`, `head` and `version` are company_pages.page()'s."""
    t, e, which = TEXT[lang], html.escape, ("es", "en").index(lang)
    n = lambda k: landing.grouped(k, lang)
    named = [(roles[slug], k) for slug, k in figures["roles"] if slug in roles][:ROWS - 1]
    rest = figures["total"] - sum(k for _, k in named)
    tables = {
        "roles": named + ([(t["other"], rest)] if rest else []),
        "skills": [(SKILLS[k], v) for k, v in figures["skills"]],
        "places": [(regions[k][lang], v) for k, v in figures["places"] if k in regions],
        "levels": [(LEVELS[k][which], v) for k, v in figures["levels"]],
        "languages": [(LANGUAGES[k][which], v) for k, v in figures["languages"]],
    }

    def block(key: str) -> str:
        title, note = t[key]
        rows = "".join(f"<li><span>{e(label)}</span><b>{n(k)}</b></li>" for label, k in tables[key][:ROWS])
        return f"""
<section class="block">
  <h2>{e(title)}</h2>{f"<p>{e(note)}</p>" if note else ""}
  <ul class="rows">{rows}</ul>
</section>""" if rows else ""
    stats = "".join(f"<div><b>{n(figures[key])}</b><span>{e(t[key if key != 'total' else 'open'])}</span></div>"
                    for key in ("total", "remote", "companies"))
    header = f"""  <h1>{landing.ink(t['h1'])}</h1>
  <p class="sub">{e(t['sub'].format(date=blog.day(date, lang)))}</p>
  <div class="btns solo">{landing.cta(lang)}</div>
  <div class="stats">{stats}</div>"""
    return landing.shell(lang, title=t["title"], share=t["title"], description=description(lang, figures), head=head,
                         version=version, paths=PATHS, header=header,
                         sections="".join(map(block, tables)) + "\n" + landing.connect(lang), guides=True)
