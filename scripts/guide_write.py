#!/usr/bin/env python3
"""Write the next guide with Claude. guides.yml runs it on Tuesdays and Fridays.

    python3 scripts/guide_write.py pick         # the next topic's id, or nothing
    python3 scripts/guide_write.py write <id>   # needs CLAUDE_CODE_OAUTH_TOKEN
    python3 scripts/guide_write.py body <id>    # the pull request's text

The writer reads web pages, so it can do little: no commands, no file outside
the repository, no writing outside blog/<id>/, no site outside
guide_check.SOURCES. A second session, which cannot write, checks the text
against the official pages. What is still wrong after REPAIRS goes to
problems.md, and guides.yml opens the pull request as a draft.
"""

from __future__ import annotations

import json
import pathlib
import re
import subprocess
import sys

import blog
import guide_check
import lib

MODEL = "claude-sonnet-5-6"
REPAIRS = 2
WAITING_MAX = 2
PROBLEMS = lib.ROOT / "problems.md"
VERDICT = {"type": "object", "required": ["problems"], "additionalProperties": False,
           "properties": {"problems": {"type": "array", "items": {"type": "string"}}}}

WRITE = """Write the guide `{id}`: {topic}. Today is {today}.
Read blog/BRIEF.md and follow it, then the files it tells you to read. Search for the official pages and read them today.
Write blog/{id}/es.md and blog/{id}/en.md and nothing else."""
REVIEW = """Check the guide in blog/{id}/ (es.md and en.md) before it is published. Nobody else will read it first.
Read blog/BRIEF.md. For each thing the guide says about another product, open the official page and see that it says so. \
For each thing it says about our tools, see api/mcp.js.
List only what would mislead a reader, what those pages contradict or do not say, and what breaks the brief: the file, \
the sentence and what is right, with the page's address. Matters of taste are not problems. With nothing wrong, the list is empty."""
REPAIR = """The guide in blog/{id}/ has these problems. Fix them in both languages and change nothing else. blog/BRIEF.md has the rules.
A step you cannot confirm on an official page comes out.

{problems}"""


def topics() -> dict[str, str]:
    brief = (blog.SOURCE / "BRIEF.md").read_text(encoding="utf-8")
    return dict(re.findall(r"^\d+\. `([a-z0-9-]+)` (.+)$", brief, flags=re.M))


def pick() -> str | None:
    """The first topic with no guide and no pull request: one closed without merging was turned down."""
    listed = subprocess.run(["gh", "pr", "list", "--state", "all", "--limit", "200", "--search", "Guide: in:title",
                             "--json", "title,state,isCrossRepository,files"], check=True, capture_output=True, text=True)
    guides = [pr for pr in json.loads(listed.stdout) if pr["title"].startswith("Guide:") and not pr["isCrossRepository"]]
    if (waiting := sum(pr["state"] == "OPEN" for pr in guides)) >= WAITING_MAX:
        print(f"{waiting} guides are waiting: nothing is written.", file=sys.stderr)
        return None
    taken = {file["path"].split("/")[1] for pr in guides for file in pr["files"] if file["path"].startswith("blog/")}
    left = [guide for guide in topics() if guide not in taken and not (blog.SOURCE / guide).exists()]
    if not left:
        print("No topics left in blog/BRIEF.md.", file=sys.stderr)
        return None
    return left[0]


def ask(prompt: str, *, tools: str, allowed: list[str], schema: dict | None = None) -> dict:
    """One session of Claude Code that can use `tools` and nothing else."""
    command = ["claude", "-p", "--restricted", "--strict-mcp-config", "--no-session-persistence",
               "--model", MODEL, "--permission-mode", "dontAsk", "--max-turns", "80", "--max-budget-usd", "4",
               "--output-format", "json", "--tools", tools, "--allowedTools", *allowed]
    if schema:
        command += ["--json-schema", json.dumps(schema)]
    done = subprocess.run(command, input=prompt, cwd=lib.ROOT, capture_output=True, text=True, timeout=1200)
    try:
        answer = json.loads(done.stdout)
        answer = answer[-1] if isinstance(answer, list) else answer
    except (ValueError, IndexError):
        raise SystemExit(f"Claude gave no answer (exit {done.returncode}): {done.stderr.strip()[-300:]}")
    print(f"{answer.get('subtype')}: {answer.get('num_turns')} turns, about ${answer.get('total_cost_usd') or 0:.2f}", flush=True)
    if answer.get("is_error"):
        raise SystemExit(f"Claude stopped: {str(answer.get('result') or answer.get('subtype'))[:300]}")
    return answer


def write(guide: str) -> None:
    facts = {"id": guide, "topic": topics()[guide], "today": lib.today_utc().isoformat()}
    web = ["WebSearch", *(f"WebFetch(domain:{host})" for host in guide_check.SOURCES)]
    writer = {"tools": "Read,Glob,Grep,Write,Edit,WebSearch,WebFetch", "allowed": [f"Edit(/blog/{guide}/**)", *web]}
    (blog.SOURCE / guide).mkdir(exist_ok=True)
    ask(WRITE.format(**facts), **writer)
    for repair in range(REPAIRS + 1):
        found = guide_check.check(guide) or ask(REVIEW.format(**facts), tools="Read,Glob,Grep,WebSearch,WebFetch",
                                                allowed=web, schema=VERDICT)["structured_output"]["problems"]
        print(f"{len(found)} problems", *found, sep="\n- ", flush=True)
        if not found:
            return
        if repair < REPAIRS:
            ask(REPAIR.format(**facts, problems="\n".join(f"- {line}" for line in found)), **writer)
    PROBLEMS.write_text("\n".join(f"- {' '.join(line.split())[:400]}" for line in found[:15]) + "\n", encoding="utf-8")


def body(guide: str) -> str:
    """The pull request's title, then its text."""
    texts = [(blog.SOURCE / guide / f"{lang}.md").read_text(encoding="utf-8") for lang in ("es", "en")]
    es, en = (blog.parse(text) for text in texts)
    pages = [url for url in guide_check.addresses("\n".join(texts)) if url.split("/")[2] not in (guide_check.OURS, "claude.ai")]
    held = PROBLEMS.read_text(encoding="utf-8") if PROBLEMS.exists() else ""
    return "\n".join([
        f"Guide: {en['title']}", "",
        f"For whoever searches “{es['title']}”. Written by {MODEL} from `blog/BRIEF.md`; nothing in it was run.", "",
        "Official pages it links to:", *(pages or ["none"]), "",
        f"Still wrong, so it stays a draft:\n\n```\n{held}```" if held else
        "`guide_merge.py` publishes it once CI is green. Turning it into a draft stops it; closing it drops the topic."])


if __name__ == "__main__":
    action, *rest = sys.argv[1:]
    if action == "pick":
        print(pick() or "")
    elif action == "write":
        write(rest[0])
    else:
        print(body(rest[0]))
