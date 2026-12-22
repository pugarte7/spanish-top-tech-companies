#!/usr/bin/env python3
"""The line history.yml keeps per run is built from the run and its log."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import run_summary

RUN = {"databaseId": 7, "workflowName": "verify", "event": "schedule", "conclusion": "success",
       "startedAt": "2026-11-22T22:00:00Z", "updatedAt": "2026-11-22T22:28:30Z", "headSha": "0123456789abcdef"}
LOG = """verify\tStore\t2026-11-22T22:01:00Z ##[group]Run python3 scripts/run_summary.py Stored "$(tail -1 out.txt)"
verify\tStore\t2026-11-22T22:01:01Z RUN_SUMMARY {"Stored": "20 companies verified, 0 not found"}
verify\tAsk\t2026-11-22T22:02:00Z RUN_SUMMARY {"Asked": "727 companies to verify"}\r
verify\tAsk\t2026-11-22T22:02:01Z RUN_SUMMARY {not json}
"""

line = run_summary.line(RUN, LOG)
assert line == {"at": "2026-11-22T22:28:30Z", "workflow": "verify", "run": 7, "event": "schedule",
                "conclusion": "success", "failed": [], "minutes": 28, "sha": "0123456",
                "summary": {"Stored": "20 companies verified, 0 not found",
                            "Asked": "727 companies to verify"}}, line
# A run with no log, or cut before it started, still leaves its line.
bare = run_summary.line({"workflowName": "refresh", "conclusion": "failure"}, "")
assert bare["summary"] == {} and bare["minutes"] is None and bare["sha"] == "", bare
# The steps that failed are named, so the line says where a run broke.
broke = run_summary.line({**RUN, "conclusion": "failure", "jobs": [{"steps": [
    {"name": "Set up job", "conclusion": "success"}, {"name": "Store what the agent found", "conclusion": "failure"},
    {"name": "Commit data/verify.json", "conclusion": "skipped"}]}]}, "")
assert broke["failed"] == ["Store what the agent found"], broke

# The crawl's refusals are counted by what was said, whatever the host.
CRAWL = """jobs:   a.wd1.myworkdayjobs.com refused Acme ([browser_error] Browser Use answered HTTP 402 creating a session); retrying in 15s
jobs:   b.wd5.myworkdayjobs.com refused Bolt (Inc) ([browser_error] Browser Use answered HTTP 402 creating a session); retrying in 30s
jobs:   c.example refused Cabify ([blocked] HTTP 403); retrying in 15s
jobs: 769 boards queried
"""
assert run_summary.refused(CRAWL) == ("[browser_error] Browser Use answered HTTP 402 creating a session x2, "
                                      "[blocked] HTTP 403 x1"), run_summary.refused(CRAWL)
assert run_summary.refused("") == ""

# A company emptied with no failure shows in the summary, as a count.
DROPS = "jobs:   sudden drop: eDreams ODIGEO 47 -> 0\njobs:   sudden drop: Bayer 16 -> 2\n"
assert run_summary.dropped(DROPS) == "2 companies lost 61 postings with no failure", run_summary.dropped(DROPS)
assert run_summary.dropped(CRAWL) == ""
print("all passed")
