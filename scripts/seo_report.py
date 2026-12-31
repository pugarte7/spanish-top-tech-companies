#!/usr/bin/env python3
"""The week's search report, in Spanish for the maintainer. seo.yml runs it on Mondays.

    python3 scripts/seo_report.py > report.md

Three parts, and the last two say so when their access is missing:

- Search engines and assistants can read the site: robots.txt lets each of
  AGENTS in, CloudFront answers them, and every guide is in the sitemap.
- Visits by the page they start on, and how many copy the MCP's address:
  PostHog, with POSTHOG_PERSONAL_API_KEY (scope query:read). A connection
  cannot be traced to a page, so the copies are the last step counted.
- What people search in Google and which searches have no page of their own:
  Search Console, with GOOGLE_ACCESS_TOKEN (ops/search-console.sh). When
  Google refuses, its answer and the properties the account can read.

The issue is private, since how many people use the site is: stdout is the
report and goes only there. stderr is the run's public log, and says only
whether each part was read, or in a word why not.
"""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

import blog
import guide_write
import lib
import market_page

SITE = "https://spanishtoptechcompanies.com"
AGENTS = ("Googlebot", "Google-Extended", "bingbot", "Applebot", "DuckAssistBot", "Amazonbot", "OAI-SearchBot", "ChatGPT-User",
          "GPTBot", "Claude-SearchBot", "Claude-User", "ClaudeBot", "PerplexityBot", "Perplexity-User", "MistralAI-User",
          "meta-externalagent", "CCBot")
PAGES = ("/es/", "/en/", "/es/blog/", "/es/mercado/", "/llms.txt", "/llms-full.txt", "/sitemap.xml")
POSTHOG = "https://eu.posthog.com/api/projects/331969/query/"
GOOGLE = "https://searchconsole.googleapis.com/webmasters/v3/sites"
# The whole domain, or the address alone if the account was given only that one.
PROPERTIES = ("sc-domain:spanishtoptechcompanies.com", f"{SITE}/")
# Below this many impressions in four weeks a search says nothing.
SEEN_MIN = 10

VISITS = """
SELECT
  multiIf(match(first_path, '^/((es|en)/blog/|es/mercado|en/market)'), first_path,
    match(first_path, '^/(es/empresas|en/companies)/'), 'Páginas de empresa',
    match(first_path, '^/(es|en)?/?$'), 'Portada', 'Otras') AS page,
  countIf(recent) AS sessions,
  countIf(NOT recent) AS before,
  countIf(recent AND copied) AS copies,
  countIf(recent AND match(source, 'google|bing|duckduckgo|yahoo|ecosia|brave|yandex|qwant|startpage')
    AND NOT match(source, 'gemini')) AS from_search,
  countIf(recent AND match(source, 'chatgpt|openai|claude|perplexity|gemini|copilot|deepseek|mistral|grok')) AS from_assistants
FROM (
  SELECT $session_id AS sid,
    argMinIf(properties.$pathname, timestamp, event = '$pageview') AS first_path,
    ifNull(argMinIf(properties.$referring_domain, timestamp, event = '$pageview'), '') AS source,
    countIf(event = 'copy') > 0 AS copied,
    min(timestamp) >= now() - INTERVAL 7 DAY AS recent
  FROM events
  WHERE event IN ('$pageview', 'copy') AND timestamp >= now() - INTERVAL 14 DAY
    AND endsWith(toString(properties.$host), 'spanishtoptechcompanies.com')
  GROUP BY sid
  HAVING countIf(event = '$pageview') > 0
)
GROUP BY page
ORDER BY sessions DESC
LIMIT 40"""
CONNECTIONS = """
SELECT countIf(timestamp >= now() - INTERVAL 7 DAY), countIf(timestamp < now() - INTERVAL 7 DAY)
FROM events
WHERE event = '$mcp_initialize' AND timestamp >= now() - INTERVAL 14 DAY
  AND properties.$mcp_server_name = 'tech-pay-spain'
  AND ifNull(toString(properties.internal), '') != 'true'
  AND ifNull(toString(properties.$virt_mcp_harness), 'Other') != 'Other'"""


def fetch(url: str, agent: str) -> tuple[int, str]:
    request = urllib.request.Request(url, headers={"User-Agent": f"Mozilla/5.0 (compatible; {agent}/1.0)"})
    try:
        with urllib.request.urlopen(request, timeout=30) as answer:
            return answer.status, answer.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as refused:
        return refused.code, ""
    except OSError:
        return 0, ""


def ask(url: str, key: str, body: dict | None = None) -> dict:
    request = urllib.request.Request(url, data=body and json.dumps(body).encode(), headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=90) as answer:
        return json.load(answer)


def table(head: tuple[str, ...], rows: list) -> list[str]:
    cell = lambda value: str(value).replace("|", "\\|").replace("`", "'")  # noqa: E731
    return [f"| {' | '.join(head)} |", f"|{' --- |' * len(head)}", *(f"| {' | '.join(map(cell, row))} |" for row in rows)]


def blocked(robots: str, codes: dict[tuple[str, str], int], sitemap: str) -> list[str]:
    """What keeps a search engine or an assistant from reading the site."""
    rules = urllib.robotparser.RobotFileParser()
    rules.parse(robots.splitlines())
    found = [f"robots.txt no deja a {agent} leer {page}" for agent, page in codes if not rules.can_fetch(agent, SITE + page)]
    found += [f"{agent} recibe {code or 'un corte'} en {page}" for (agent, page), code in codes.items() if code != 200]
    expected = [path for guide in (None, *blog.guides()) for path in blog.paths(guide).values()] + list(market_page.PATHS.values())
    return found + [f"{path} no está en el sitemap" for path in expected if f"<loc>{SITE}{path}</loc>" not in sitemap]


def access() -> list[str]:
    pairs = [(agent, page) for agent in AGENTS for page in PAGES]
    with concurrent.futures.ThreadPoolExecutor(12) as pool:
        codes = dict(zip(pairs, pool.map(lambda pair: fetch(SITE + pair[1], pair[0])[0], pairs)))
    found = blocked(fetch(f"{SITE}/robots.txt", "Googlebot")[1], codes, fetch(f"{SITE}/sitemap.xml", "Googlebot")[1])
    return [f"- {line}" for line in found[:20]] or [
        f"Todo bien: {len(AGENTS)} robots de buscadores y asistentes pueden leer la web, y las guías están en el sitemap."]


def visits(key: str) -> list[str]:
    rows, connections = (ask(POSTHOG, key, {"query": {"kind": "HogQLQuery", "query": query}, "name": "seo report"})["results"]
                         for query in (VISITS, CONNECTIONS))
    now, before = connections[0]
    return [*table(("Página de entrada", "Sesiones", "Semana anterior", "Copian el MCP", "De buscadores", "De asistentes"), rows),
            "", f"Conexiones de agentes al MCP en total: {now} (la semana anterior, {before}). "
                "No se puede saber de qué página viene cada una."]


def unanswered(rows: list[dict]) -> list[tuple]:
    """Searches that show the site but no guide or market page, most seen first."""
    seen: dict[str, list[dict]] = {}
    for row in rows:
        seen.setdefault(row["keys"][0], []).append(row)
    own = ("/blog/", "/mercado/", "/market/", "/empresas/", "/companies/")
    return sorted(((query, sum(int(row["impressions"]) for row in found), round(min(row["position"] for row in found), 1))
                   for query, found in seen.items() if not any(part in row["keys"][1] for row in found for part in own)),
                  key=lambda each: -each[1])


def properties(token: str) -> dict[str, str]:
    """What the account can read in Search Console, each with its permission."""
    return {site["siteUrl"]: site["permissionLevel"] for site in ask(GOOGLE, token).get("siteEntry", [])}


def property_url(listed: dict[str, str]) -> str:
    chosen = next((each for each in PROPERTIES if listed.get(each, "siteUnverifiedUser") != "siteUnverifiedUser"), PROPERTIES[0])
    return f"{GOOGLE}/{urllib.parse.quote(chosen, safe='')}/searchAnalytics/query"


def refusal(error: urllib.error.HTTPError, token: str) -> tuple[str, list[str]]:
    """Why Google said no: a word for the public log, and for the private issue
    its answer and what the account can read."""
    try:
        said = json.load(error)["error"]
        words = [each.get("reason") for each in (*said.get("details", []), *said.get("errors", []))] + [said.get("status")]
        message = said.get("message")
    except (ValueError, KeyError, TypeError, AttributeError):
        words, message = [], None
    word = next((each for each in words if each and re.fullmatch(r"\w+", each)), "")
    try:
        listed = [f"`{site}` ({level})" for site, level in properties(token).items()]
        found = f"La cuenta puede leer: {', '.join(listed)}." if listed else "La cuenta no tiene acceso a ninguna propiedad."
    except Exception as again:
        found = f"Tampoco da la lista de propiedades de la cuenta ({type(again).__name__} {getattr(again, 'code', '')})."
    return word, [f"Google dice: {message or 'nada más'}", "", found, ""]


def searches(token: str) -> list[str]:
    url = property_url(properties(token))
    today = lib.today_utc()
    body = {"startDate": (today - dt.timedelta(days=30)).isoformat(), "endDate": (today - dt.timedelta(days=2)).isoformat()}
    top = ask(url, token, {**body, "dimensions": ["query"], "rowLimit": 15}).get("rows", [])
    rows = ask(url, token, {**body, "dimensions": ["query", "page"], "rowLimit": 5000}).get("rows", [])
    missing = [each for each in unanswered(rows) if each[1] >= SEEN_MIN][:15]
    return [*table(("Búsqueda", "Clics", "Veces que salimos", "Puesto"),
                   [(row["keys"][0], int(row["clicks"]), int(row["impressions"]), round(row["position"], 1)) for row in top]),
            "", "**Búsquedas sin página propia**, candidatas a guía:", "",
            *(table(("Búsqueda", "Veces que salimos", "Mejor puesto"), missing) if missing else ["Ninguna con datos suficientes."])]


def guides() -> str:
    left = sum(not (blog.SOURCE / guide).exists() for guide in guide_write.topics())
    return f"Hay {len(blog.guides())} guías publicadas y quedan {left} temas en `blog/BRIEF.md`." + (
        "" if left > 2 else " **Hay que añadir temas**: sin ellos no se escribe ninguna más.")


def part(title: str, name: str, read, how: str, why=None) -> list[str]:
    """One section. A source that is missing or fails takes its section, not the
    report. `why` reads what a source answers when it refuses."""
    if not (key := os.environ.get(name)):
        print(f"{name}: no access", file=sys.stderr)
        return [f"## {title}", "", how, ""]
    try:
        lines = read(key)
    except Exception as error:  # its message could quote the data: only the type is shown
        word, more = why(error, key) if why and isinstance(error, urllib.error.HTTPError) else ("", [])
        reason = " ".join(str(each) for each in (type(error).__name__, getattr(error, "code", ""), word) if each)
        print(f"{name}: {reason}", file=sys.stderr)
        return [f"## {title}", "", f"No se ha podido leer esta semana ({reason}).", "", *more]
    print(f"{name}: read", file=sys.stderr)
    return [f"## {title}", "", *lines, ""]


def main() -> int:
    print("\n".join([
        "## Buscadores y asistentes", "", *access(), "", guides(), "",
        *part("Visitas de la semana", "POSTHOG_PERSONAL_API_KEY", visits,
              "Falta el secreto `POSTHOG_PERSONAL_API_KEY`: una clave personal de PostHog con el permiso `query:read`."),
        *part("Búsquedas en Google, últimas cuatro semanas", "GOOGLE_ACCESS_TOKEN", searches,
              "Falta el acceso a Search Console: los pasos están en `ops/search-console.sh`.", refusal)]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
