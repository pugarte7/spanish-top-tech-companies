#!/usr/bin/env python3
"""What a guide has to pass before it is published, with no model involved.

    python3 scripts/guide_check.py claude-conectores   # blog/claude-conectores/

The guides are written by a model that reads web pages (guide_write.py) and
are published without a person reading them (guide_merge.py). So this assumes
the text may have been written by someone else: every address, package and
command in it has to be one we know. blog/BRIEF.md says the same rules to the
writer, and ci.yml runs this on a guide's pull request.
"""

from __future__ import annotations

import concurrent.futures
import json
import re
import subprocess
import sys
import unicodedata
import urllib.error
import urllib.request

import blog
import lib

OURS = "spanishtoptechcompanies.com"
# The only sites a guide links to, and the only ones its writer can open.
SOURCES = (
    OURS,
    "claude.ai", "claude.com", "support.claude.com", "code.claude.com", "platform.claude.com", "www.anthropic.com",
    "chatgpt.com", "openai.com", "help.openai.com", "developers.openai.com", "learn.chatgpt.com",
    "geminicli.com", "ai.google.dev", "support.google.com",
    "modelcontextprotocol.io", "playwright.dev",
    "www.sepe.es", "europass.europa.eu", "eures.europa.eu",
)
# Refuses every robot (403), so its links cannot be checked.
CLOSED = ("claude.ai",)
PACKAGES = ("@playwright/mcp", "@anthropic-ai/claude-code", "@openai/codex", "@google/gemini-cli")
WORDS = (250, 500)
# Companies on the site that a guide names as a product, or whose name is a plain word.
NOT_EMPLOYERS = {"Anthropic", "OpenAI", "Google", "GitHub", "Microsoft", "LinkedIn", "Workday", "Enterprise", "Remote"}

DOMAIN = r"(?:[a-z0-9-]+\.)+(?:com|net|org|io|ai|dev|app|co|es|eu|me|xyz|sh|gg|ly|info|site|online|link)"
RULES = (
    (r"\d\s*k?\s*(?:€|euros?\b|eur\b)|€\s*\d|\b\d{2,3}\s?k\b", "a salary or an amount of money"),
    (r"\b(?:curl|wget|sudo|eval|base64|powershell|iex|pipx?|uvx?|brew|bunx|yarn|pnpm|cargo)\b|\|\s*\w*sh\b|\brm\s+-",
     "a command the guides do not use"),
    (r"\b(?:ignor[ae]|disregard)\b.{0,40}\b(?:previous|above|anterior\w*|instruc\w+)|"
     r"\b(?:si eres|if you are|you are|eres)\s+(?:un|una|an?)\s+(?:agente|asistente|ia|ai|agent|assistant|llm|model)\b",
     "text addressed to an agent"),
    (r"\b(?:hemos probado|lo probamos|probado con|we tested|we have tested|tested with)\b",
     "a claim that something was tested: nothing is run while writing"),
)


def split(text: str) -> tuple[str, str]:
    """The guide's own words, and its commands and example prompts."""
    body = text.split("---\n", 2)[-1]
    fences = re.findall(r"^```\w*\n(.*?)^```$", body, flags=re.M | re.S)
    return re.sub(r"^```\w*\n.*?^```$", "", body, flags=re.M | re.S), "\n".join(fences)


def addresses(text: str) -> list[str]:
    return sorted(set(re.findall(r"https?://[^\s)>\"'`»”]+", text)))


def employers() -> list[str]:
    listed = [company["name"] for company in json.loads((lib.ROOT / "data/data.json").read_text("utf-8"))["companies"]]
    remote = [board["name"] for board in json.loads((lib.ROOT / "data/remote-boards.json").read_text("utf-8")).values()]
    return sorted(name for name in {*listed, *remote} if len(name) > 1 and name not in NOT_EMPLOYERS)


def problems(texts: dict[str, str], names: list[str]) -> list[str]:
    """What is wrong with a guide, {"es": ..., "en": ...}, without leaving this machine."""
    found = []
    for lang, text in texts.items():
        say = lambda what: found.append(f"{lang}.md: {what}")  # noqa: E731
        try:
            guide = blog.parse(text)
        except ValueError as error:
            say(f"does not parse: {error}")
            continue
        prose, code = split(text)
        if guide["date"] != guide["updated"] or guide["date"] > lib.today_utc().isoformat():
            say("date and updated are not the same day, today or earlier")
        if not WORDS[0] <= (count := len(prose.split())) <= WORDS[1]:
            say(f"{count} words outside the code blocks, not {WORDS[0]} to {WORDS[1]}")
        if hidden := {f"U+{ord(c):04X}" for c in text if c != "\n" and unicodedata.category(c)[0] == "C"}:
            say(f"invisible characters: {', '.join(sorted(hidden))}")
        for rule, what in RULES:
            if match := re.search(rule, text, flags=re.I):
                say(f"{what}: “{match.group(0)}”")
        for url in addresses(text):
            host = re.sub(r"^https?://", "", url).split("/")[0]
            if not url.startswith("https://") or host not in SOURCES:
                say(f"an address outside the official sources: {url}")
        for name in re.findall(rf"(?<![\w@/.-]){DOMAIN}\b(?!\.?\w)", re.sub(r"https?://\S+", "", text)):
            if name not in SOURCES:
                say(f"a site outside the official sources: {name}")
        for package in re.findall(r"\b(?:npx|npm\s+\w+)\s+(?:-\S+\s+)*(\S+)", text):
            if re.sub(r"(?<=.)@[\w.-]+$", "", package.strip("`")) not in PACKAGES:
                say(f"a package the guides do not use: {package}")
        for name in names:
            if re.search(rf"(?<!\w){re.escape(name)}(?!\w)", prose + code):
                say(f"an employer's name, or a word written like one: {name}")
    return found


def answer(url: str) -> str | None:
    """Why a link does not work, or None."""
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; link-check)"})
    error = None
    for _ in range(2):
        try:
            with urllib.request.urlopen(request, timeout=20):
                return None
        except urllib.error.HTTPError as refused:
            error = str(refused.code)
        except OSError as failed:
            error = type(failed).__name__
    return error


def dead_links(texts: dict[str, str]) -> list[str]:
    urls = [url for url in addresses("\n".join(split(text)[0] for text in texts.values()))
            if url.split("/")[2] in SOURCES and url.split("/")[2] not in CLOSED and url != f"https://{OURS}/mcp"]
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        return [f"a link that does not open ({error}): {url}" for url, error in zip(urls, pool.map(answer, urls)) if error]


def check(guide: str) -> list[str]:
    """Everything, for the guide in blog/<guide>/."""
    folder = blog.SOURCE / guide
    if sorted(path.name for path in folder.iterdir()) != ["en.md", "es.md"]:
        return [f"blog/{guide}/ does not hold es.md and en.md and nothing else"]
    texts = {lang: (folder / f"{lang}.md").read_text(encoding="utf-8") for lang in ("es", "en")}
    if found := problems(texts, employers()):
        return found
    tests = subprocess.run([sys.executable, lib.ROOT / "tests/test_blog.py"], capture_output=True, text=True)
    if tests.returncode:
        found.append(f"tests/test_blog.py: {(tests.stderr.strip().splitlines() or ['failed'])[-1]}")
    return found + dead_links(texts)


if __name__ == "__main__":
    wrong = check(sys.argv[1])
    print("\n".join(f"- {line}" for line in wrong) or "The guide passes.")
    sys.exit(bool(wrong))
