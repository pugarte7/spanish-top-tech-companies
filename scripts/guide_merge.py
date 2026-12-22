#!/usr/bin/env python3
"""Publish the guides that pass every check. guides-merge.yml runs it.

    python3 scripts/guide_merge.py             # each open "Guide:" pull request
    python3 scripts/guide_merge.py --dry-run   # say what it would do

No model takes part. It runs main's code and reads the pull request's two files
as text, at the commit it then merges. Only pull requests from a branch of this
repository, by its owner or by Actions, are looked at: anyone can open one from
a fork, with any title. A draft is one the second session found problems in
(guide_write.py), or one the maintainer stopped, and is left alone. One that
fails stays open with a comment that says why, for the maintainer to read.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys

import blog
import guide_check
import lib

REPO = os.environ.get("GITHUB_REPOSITORY", "pugarte7/spanish-top-tech-companies")
AUTHORS = (REPO.split("/")[0], "app/github-actions")
A_WEEK = 2
FIELDS = "number,title,isDraft,isCrossRepository,author,baseRefName,headRefName,headRefOid,mergeable"


def run(*command: str) -> str:
    return subprocess.run(command, check=True, capture_output=True, text=True, cwd=lib.ROOT).stdout


def ours(pr: dict) -> bool:
    return (pr["title"].startswith("Guide:") and pr["baseRefName"] == "main" and not pr["isDraft"]
            and not pr["isCrossRepository"] and pr["author"]["login"] in AUTHORS)


def guide_of(files: list[dict]) -> str | None:
    """The guide a pull request adds, or None when it touches anything else."""
    added = sorted(file["filename"] for file in files if file["status"] == "added")
    match = re.fullmatch(r"blog/([a-z0-9-]+)/en\.md", added[0]) if len(files) == len(added) == 2 else None
    return match.group(1) if match and added[1] == f"blog/{match.group(1)}/es.md" else None


def wrong_with(guide: str, commit: str) -> list[str]:
    """The checks, over the two files as they are in that commit."""
    folder = blog.SOURCE / guide
    if folder.exists():
        return [f"blog/{guide}/ is already on main"]
    # Only where the checkout is shallow already, as in Actions: in a full clone
    # --depth cuts its history, and every worktree's with it.
    shallow = run("git", "rev-parse", "--is-shallow-repository").strip() == "true"
    run("git", "fetch", "-q", *(("--depth", "1") if shallow else ()), "origin", commit)
    listed = run("git", "ls-tree", commit, f"blog/{guide}/").splitlines()
    if len(listed) != 2 or any(not line.startswith("100644 blob ") for line in listed):
        return [f"blog/{guide}/ does not hold two plain files"]
    folder.mkdir()
    try:
        for lang in ("es", "en"):
            (folder / f"{lang}.md").write_text(run("git", "show", f"{commit}:blog/{guide}/{lang}.md"), encoding="utf-8")
        return guide_check.check(guide)
    finally:
        for lang in ("es", "en"):
            (folder / f"{lang}.md").unlink(missing_ok=True)
        folder.rmdir()


def tested(pr: dict, dry: bool) -> bool | None:
    """Whether CI passed on this very commit; None while there is no answer. Actions' own pull requests start none."""
    runs = json.loads(run("gh", "run", "list", "-R", REPO, "--workflow", "ci.yml", "--commit", pr["headRefOid"],
                          "--json", "status,conclusion"))
    runs = [each for each in runs if each["conclusion"] != "cancelled"]
    if not runs and not dry:
        run("gh", "workflow", "run", "ci.yml", "-R", REPO, "--ref", pr["headRefName"])
    done = [each["conclusion"] for each in runs if each["status"] == "completed"]
    return None if not done else "success" in done


def published_this_week() -> int:
    since = (lib.today_utc() - dt.timedelta(days=6)).isoformat()
    merged = json.loads(run("gh", "pr", "list", "-R", REPO, "--state", "merged", "--limit", "50",
                            "--search", f"Guide: in:title merged:>={since}", "--json", "title"))
    return sum(pr["title"].startswith("Guide:") for pr in merged)


def decide(pr: dict, published: int, dry: bool) -> tuple[str, list[str]]:
    """merge, wait or hold, and why. `published` is how many went out in the last seven days."""
    files = json.loads(run("gh", "api", f"repos/{REPO}/pulls/{pr['number']}/files?per_page=100"))
    guide = guide_of(files)
    if not guide:
        return "hold", ["it does more than add one guide's es.md and en.md"]
    if found := wrong_with(guide, pr["headRefOid"]):
        return "hold", found
    if pr["mergeable"] == "CONFLICTING":
        return "hold", ["it conflicts with main"]
    passed = tested(pr, dry)
    if passed is None:
        return "wait", ["CI has not finished"]
    if not passed:
        return "hold", ["CI failed"]
    if published >= A_WEEK:
        return "wait", [f"{A_WEEK} guides were published in the last seven days"]
    return "merge", []


def main(argv: list[str]) -> int:
    dry, merged = "--dry-run" in argv, 0
    waiting = json.loads(run("gh", "pr", "list", "-R", REPO, "--state", "open", "--limit", "200", "--json", FIELDS))
    # Counted once: GitHub's search takes a while to list what this run merges.
    published = published_this_week()
    for pr in sorted(filter(ours, waiting), key=lambda pr: pr["number"]):
        verdict, why = decide(pr, published + merged, dry)
        print(f"#{pr['number']}: {verdict}", *why, sep="\n- ", flush=True)
        if dry:
            continue
        number = str(pr["number"])
        if verdict == "hold":
            text = "Not published:\n\n```\n" + "\n".join(f"- {line[:400]}" for line in why[:15]) + "\n```"
            run("gh", "pr", "comment", number, "-R", REPO, "--edit-last", "--create-if-none", "--body", text)
        elif verdict == "merge":
            run("gh", "pr", "merge", number, "-R", REPO, "--merge", "--match-head-commit", pr["headRefOid"])
            merged += 1
    if merged:
        # A merge with Actions' own token starts no workflow.
        run("gh", "workflow", "run", "deploy.yml", "-R", REPO, "--ref", "main", "-f", "reuse_jobs=true")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
