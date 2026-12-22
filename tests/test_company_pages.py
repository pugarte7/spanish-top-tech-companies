#!/usr/bin/env python3
"""The company pages say how many postings a company has, and nothing of them.

    python3 tests/test_company_pages.py          # the pages, from made-up postings
    python3 tests/test_company_pages.py --built  # and site.py --companies over a built _site/
"""
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import blog
import company_pages

ROLES = {"software-engineer": "Software Engineer", "sales": "Sales"}
REGIONS = {"MD": {"es": "Madrid", "en": "Madrid"}, "CT": {"es": "Cataluña", "en": "Catalonia"}}


def posting(k: int, **over) -> dict:
    """One posting as jobs.json has it, with words no page may repeat."""
    return {"id": f"greenhouse:acme:{k}", "company": "Acme", "slug": "acme", "title": f"Zeppelin Pilot {k}",
            "url": f"https://job-boards.greenhouse.io/acme/jobs/77{k}", "ats": "greenhouse",
            "location": f"Calle Falsa {k}", "workplace": None, "department": "Hangar",
            "roles": ["software-engineer"], "regions": ["MD"], "keywords": ["dirigible"], **over}


def render(company: dict, lang: str = "es") -> str:
    return company_pages.page(lang, company, roles=ROLES, regions=REGIONS, head="", version="v")


# A page from MIN_POSTINGS postings up, and none under it.
assert company_pages.MIN_POSTINGS == 5
assert company_pages.companies([posting(k) for k in range(4)], {}) == []
five = [posting(0, workplace="remote"), posting(1, regions=["MD", "CT"]), posting(2, roles=["sales", "software-engineer"]),
        posting(3, roles=[]), posting(4)]
[acme] = company_pages.companies(five, {})
assert acme == {"slug": "acme", "name": "Acme", "total": 5, "remote": 1, "places": [("MD", 5), ("CT", 1)],
                # A posting counts under its first role only.
                "roles": [("software-engineer", 3), ("sales", 1)],
                "board": "https://boards.greenhouse.io/acme"}, acme

branded = [{**j, "aliases": [{"company": "Partner", "slug": "partner", "id": j["id"] + "#partner"}]} for j in five]
assert [(c["slug"], c["total"]) for c in company_pages.companies(branded, {})] == [("acme", 5), ("partner", 5)]

# A company the site has no salaries for has no slug in the index: its name gives one.
[unlisted] = company_pages.companies([posting(k, company="Ernst & Young", slug=None) for k in range(5)], {})
assert unlisted["slug"] == "ernst-young", unlisted
# The one with most postings comes first.
both = company_pages.companies(five + [posting(k, company="Big", slug="big") for k in range(7)], {})
assert [c["slug"] for c in both] == ["big", "acme"], both

# The board: the careers page set by hand, else the ATS's board, else the site the postings are on.
assert company_pages.board("https://acme.example/careers", five) == "https://acme.example/careers"
assert company_pages.board({"ats": "greenhouse", "board": "acme"}, five) == "https://boards.greenhouse.io/acme"
workday = [posting(k, id=f"workday:acme/wd3/Careers:{k}") for k in range(5)]
assert company_pages.board(None, workday) == "https://acme.wd3.myworkdayjobs.com/Careers"
own = [posting(k, id=f"jsonld:careers.acme.example/:{k}", url=f"https://careers.acme.example/job/{k}") for k in range(5)]
assert company_pages.board(None, own) == "https://careers.acme.example/"
shared = [posting(k, id=f"sfclassic:acme:{k}", url=f"https://career5.successfactors.eu/job/{k}") for k in range(5)]
assert company_pages.board(None, shared) is None

# The page has the name, the counts and the board, in each language.
for lang, words in (("es", ("Ofertas de trabajo en <mark>Acme</mark>", "ofertas abiertas hoy", "en remoto", "en Madrid",
                            "Ver el portal de Acme", "Otros roles", 'href="/en/companies/acme/"')),
                    ("en", ("Jobs at <mark>Acme</mark> in Spain", "open postings today", "remote", "in Madrid",
                            "See Acme&#x27;s job board", "Other roles", 'href="/es/empresas/acme/"'))):
    text = render(acme, lang)
    for word in words:
        assert word in text, (lang, word)
    assert "<b>5</b>" in text and "<li><span>Software Engineer</span><b>3</b></li>" in text, lang
    assert 'href="https://boards.greenhouse.io/acme"' in text, lang
    assert 'data-copy="https://spanishtoptechcompanies.com/mcp"' in text, lang
    assert '<code>spanishtoptechcompanies.com/mcp</code>' in text, lang
    assert 'class="logos"' in text and text.count('src="/agents/') == 6, lang
    # Three figures at most: the total, the remote ones, one place.
    assert text.count("<div><b>") == 3 and "Catalonia" not in text and "Cataluña" not in text, lang
    # Nothing of a posting: no title, address, id, place or word of its own.
    for secret in ("Zeppelin", "/jobs/", "greenhouse:acme", "Calle Falsa", "Hangar", "dirigible"):
        assert secret not in text, (lang, secret)
assert set(company_pages.TEXT["es"]) == set(company_pages.TEXT["en"])

# With no board the blue button stands alone, and with no role known there are no rows.
bare = render({**acme, "board": None, "roles": []})
assert 'class="btns solo"' in bare and "btn2" not in bare and 'class="rows"' not in bare, bare
# A name is text, never markup.
odd = render({**acme, "name": "A&B <i>"})
assert "A&amp;B &lt;i&gt;" in odd and "<i>" not in odd.replace('<i>1</i>', ""), odd

if "--built" in sys.argv:
    # The crawl runs only in deploys, so the built site gets made-up postings.
    site, index = ROOT / "_site", ROOT / "_site" / "api" / "v1" / "jobs.json"
    assert not index.exists(), "a job index is already there"
    index.write_text(json.dumps({"generated_at": "2026-12-10T05:00:00Z", "jobs": five + [posting(9, company="Few", slug="few")]}),
                     encoding="utf-8")
    try:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "site.py"), "--companies"], check=True, cwd=ROOT)
    finally:
        index.unlink()
    for lang, folder in (("es", "empresas"), ("en", "companies")):
        built = (site / lang / folder / "acme" / "index.html").read_text(encoding="utf-8")
        assert f'<link rel="canonical" href="https://spanishtoptechcompanies.com/{lang}/{folder}/acme/">' in built, lang
        assert 'hreflang="x-default" href="https://spanishtoptechcompanies.com/es/empresas/acme/"' in built, lang
        assert "Zeppelin" not in built and "/jobs/" not in built, lang
        assert not (site / lang / folder / "few").exists(), lang
    sitemap = (site / "sitemap.xml").read_text(encoding="utf-8")
    # Home, legal, the market page and Acme in two languages, and the guides.
    assert sitemap.count("<url>") == 8 + 2 * len(blog.addresses()), sitemap
    assert "Zeppelin" not in (site / "es" / "mercado" / "index.html").read_text(encoding="utf-8")
    assert "<loc>https://spanishtoptechcompanies.com/en/companies/acme/</loc><lastmod>2026-12-10</lastmod>" in sitemap, sitemap

print("the company pages count postings and repeat none")
