"""The guides, in Spanish and English: blog/<id>/es.md and en.md, one text each.

A guide is Markdown with its facts between two --- lines: slug, title,
description, date and updated. The site has no dependencies, so markdown()
reads the part of Markdown the guides use and refuses the rest. site.py owns
the head and writes the pages, as it does for landing.py.
"""

from __future__ import annotations

import functools
import html
import re

import landing
import lib

SOURCE = lib.ROOT / "blog"
FACTS = ("slug", "title", "description", "date", "updated")
MONTHS = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre",
          "noviembre", "diciembre")
MONTHS_EN = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
             "November", "December")
TEXT = {
    "es": {"title": "Guías para buscar trabajo tech con tu agente · Spanish Top Tech Companies",
           "h1": "Guías para buscar trabajo **con tu agente**",
           "description": "Cómo conectar Claude, Claude Code, Codex o Gmail para buscar trabajo tech en España y aplicar con tu sí.",
           "updated": "Actualizada el {date}", "all": "Todas las guías"},
    "en": {"title": "Guides to finding a tech job with your agent · Spanish Top Tech Companies",
           "h1": "Guides to finding a job **with your agent**",
           "description": "How to connect Claude, Claude Code, Codex or Gmail to find tech jobs in Spain and apply with your yes.",
           "updated": "Updated {date}", "all": "All guides"},
}


def day(date: str, lang: str) -> str:
    year, month, number = (int(part) for part in date.split("-"))
    return f"{number} de {MONTHS[month - 1]} de {year}" if lang == "es" else f"{number} {MONTHS_EN[month - 1]} {year}"


def inline(text: str) -> str:
    """`code`, **bold** and [links](/path or https://) in one line of text."""
    def words(part: str) -> str:
        part = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", html.escape(part))

        def link(m: re.Match) -> str:
            label, url = m.groups()
            if url.startswith("https://"):
                return f'<a href="{url}" target="_blank" rel="noopener">{label}</a>'
            if url.startswith("/") and not url.startswith("//"):
                return f'<a href="{url}">{label}</a>'
            raise ValueError(f"a link goes to https:// or to a path of the site: {url}")
        return re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", link, part)
    return "".join(f"<code>{html.escape(part)}</code>" if k % 2 else words(part)
                   for k, part in enumerate(text.split("`")))


def markdown(text: str) -> str:
    """Paragraphs, ## headings, - and 1. lists and ``` blocks. A block ends at a blank line."""
    out = []
    # A fence may hold blank lines, so the fences are taken out first.
    for k, part in enumerate(re.split(r"^```\w*\n(.*?)^```$", text, flags=re.M | re.S)):
        if k % 2:
            out.append(f"<pre><code>{html.escape(part.rstrip())}</code></pre>")
            continue
        for block in filter(None, (b.strip() for b in re.split(r"\n\s*\n", part))):
            lines = block.split("\n")
            if block.startswith("## ") and len(lines) == 1:
                out.append(f"<h2>{inline(block[3:])}</h2>")
            elif all(line.startswith("- ") for line in lines):
                out.append("<ul>" + "".join(f"<li>{inline(line[2:])}</li>" for line in lines) + "</ul>")
            elif all(re.match(r"\d+\. ", line) for line in lines):
                out.append("<ol>" + "".join(f"<li>{inline(line.split('. ', 1)[1])}</li>" for line in lines) + "</ol>")
            elif re.match(r"(#|>|\||- |\d+\. |!\[|<)", block):
                raise ValueError(f"markdown() does not read this: {lines[0]}")
            else:
                out.append(f"<p>{inline(' '.join(lines))}</p>")
    return "\n".join(out)


def parse(text: str) -> dict:
    _, facts, body = text.split("---\n", 2)
    guide = dict(line.split(": ", 1) for line in facts.strip().split("\n"))
    if tuple(guide) != FACTS:
        raise ValueError(f"a guide's facts are {FACTS}, not {tuple(guide)}")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", guide["slug"]):
        raise ValueError(f"not a slug: {guide['slug']}")
    return {**guide, "body": markdown(body)}


@functools.cache
def guides() -> list[dict[str, dict]]:
    """Every guide in both languages, the newest first."""
    found = [{lang: parse((folder / f"{lang}.md").read_text(encoding="utf-8")) for lang in ("es", "en")}
             for folder in sorted(SOURCE.iterdir()) if folder.is_dir()]
    return sorted(found, key=lambda g: g["es"]["date"], reverse=True)


def paths(guide: dict[str, dict] | None = None) -> dict[str, str]:
    """A guide's address in each language, or the list's with none."""
    return {lang: f"/{lang}/blog/" + (f"{guide[lang]['slug']}/" if guide else "") for lang in ("es", "en")}


def addresses() -> list[tuple[dict[str, str], str]]:
    """For the sitemap: the list and each guide, with the day it last changed."""
    changed = [(paths(g), max(g[lang]["updated"] for lang in g)) for g in guides()]
    return [(paths(), max(date for _, date in changed)), *changed]


def article_ld(lang: str, guide: dict, url: str) -> dict:
    site = {"@type": "Organization", "name": landing.TEXT[lang]["name"], "url": f"https://{landing.MCP[:-4]}/"}
    return {"@context": "https://schema.org", "@type": "BlogPosting", "headline": guide["title"],
            "description": guide["description"], "datePublished": guide["date"], "dateModified": guide["updated"],
            "inLanguage": lang, "mainEntityOfPage": url, "author": site, "publisher": site}


def page(lang: str, guide: dict[str, dict], *, head: str, version: str) -> str:
    t, g, e = TEXT[lang], guide[lang], html.escape
    date = f'<time datetime="{g["updated"]}">{e(t["updated"].format(date=day(g["updated"], lang)))}</time>'
    sections = f"""<article class="post">
  <h1>{e(g['title'])}</h1>
  {date}
{g['body']}
  <p><a href="{paths()[lang]}">{e(t['all'])}</a></p>
</article>
{landing.connect(lang)}"""
    return landing.shell(lang, title=f"{g['title']} · {landing.TEXT[lang]['name']}", share=g["title"],
                         description=g["description"], head=head, version=version, paths=paths(guide),
                         header="", sections=sections, guides=True)


def index(lang: str, *, head: str, version: str) -> str:
    t, e = TEXT[lang], html.escape
    rows = "".join(f'<li><a href="{paths(g)[lang]}">{e(g[lang]["title"])}</a></li>' for g in guides())
    return landing.shell(lang, title=t["title"], share=t["title"], description=t["description"], head=head,
                         version=version, paths=paths(), header=f"  <h1>{landing.ink(t['h1'])}</h1>",
                         sections=f'<section class="block guides">\n  <ul class="rows">{rows}</ul>\n</section>', guides=True)
