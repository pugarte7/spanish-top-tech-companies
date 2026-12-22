#!/usr/bin/env python3
"""The guides, the market page and what is announced to IndexNow.

    python3 tests/test_blog.py
"""
import datetime
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import blog
import indexnow
import landing
import market_page

# Text is text, never markup, and only what the guides use is read.
assert blog.markdown("A <b> & `x < y`\nmore **bold**") == "<p>A &lt;b&gt; &amp; <code>x &lt; y</code> more <strong>bold</strong></p>"
assert blog.markdown("1. a\n2. b\n\n- c") == "<ol><li>a</li><li>b</li></ol>\n<ul><li>c</li></ul>"
assert blog.markdown("```\na\n\n<b>\n```") == "<pre><code>a\n\n&lt;b&gt;</code></pre>"
for refused in ("# Title", "| a |", "[x](javascript:1)", "[x](//evil.example)", "<script>", "- a\nb"):
    try:
        blog.markdown(refused)
    except ValueError:
        continue
    raise AssertionError(refused)

pages = {path for guide in blog.guides() for path in blog.paths(guide).values()}
assert len(pages) == 2 * len(blog.guides()), "two guides share an address"
for guide in blog.guides():
    for lang, g in guide.items():
        text = blog.page(lang, guide, head="", version="v")
        assert text.count("<h1>") == 1 and 'data-copy="https://spanishtoptechcompanies.com/mcp"' in text, g["slug"]
        assert len(g["description"]) <= 170 and g["date"] <= g["updated"], g["slug"]
        # docs/STYLE.md, Writing.
        prose = re.sub(r"<pre>.*?</pre>", "", g["body"], flags=re.S)
        for mark in ("—", "–", "!", "¡"):
            assert mark not in prose + g["title"] + g["description"], (g["slug"], mark)
        for link in re.findall(r'href="(/[^"]*)"', g["body"]):
            assert link in pages | {market_page.PATHS[lang]} and link.startswith(f"/{lang}/"), (g["slug"], link)

# The market page counts postings and repeats none.
job = {"id": "x:1", "company": "Zeppelin", "slug": None, "title": "Hangar Pilot", "url": "https://z.example/77",
       "workplace": "remote", "roles": ["sales", "legal"], "regions": ["MD"], "keywords": ["python", "dirigible", "english"],
       "seniority": "senior"}
figures = market_page.count([job, {**job, "workplace": None, "roles": [], "seniority": None}])
assert (figures["total"], figures["remote"], figures["companies"]) == (2, 1, 1), figures
assert figures["roles"] == [("sales", 1)] and figures["skills"] == [("python", 2)], figures
for lang in ("es", "en"):
    text = market_page.page(lang, figures, date="2026-12-21", roles={"sales": "Sales"},
                            regions={"MD": {"es": "Madrid", "en": "Madrid"}}, head="", version="v")
    for secret in ("Zeppelin", "Hangar", "z.example", "dirigible"):
        assert secret not in text, (lang, secret)
    assert "<li><span>Python</span><b>2</b></li>" in text, lang
assert set(market_page.TEXT["es"]) == set(market_page.TEXT["en"]) and set(blog.TEXT["es"]) == set(blog.TEXT["en"])

# The home page links to them in its footer and nowhere else.
for lang in ("es", "en"):
    home = landing.page(lang, head="", stars=None, version="v")
    body, footer = home.split("<footer")
    for path in (blog.paths()[lang], market_page.PATHS[lang]):
        assert path not in body and path in footer, (lang, path)
    assert market_page.PATHS[lang] in blog.index(lang, head="", version="v"), lang

# Only what changed since yesterday is announced, and never a company page.
entry = "<url><loc>https://spanishtoptechcompanies.com{}</loc><lastmod>{}</lastmod></url>".format
sitemap = entry("/es/mercado/", "2026-12-22") + entry("/es/blog/", "2026-12-20") + entry("/es/empresas/acme/", "2026-12-22")
assert indexnow.changed(sitemap, datetime.date(2026, 12, 22)) == ["https://spanishtoptechcompanies.com/es/mercado/"]

print("the guides render, the market page repeats no posting")
