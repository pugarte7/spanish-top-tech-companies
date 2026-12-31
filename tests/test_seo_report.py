#!/usr/bin/env python3
"""The weekly search report, offline.

    python3 tests/test_seo_report.py
"""
import contextlib
import io
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import blog
import market_page
import seo_report

paths = [path for guide in (None, *blog.guides()) for path in blog.paths(guide).values()] + list(market_page.PATHS.values())
sitemap = "".join(f"<loc>{seo_report.SITE}{path}</loc>" for path in paths)
codes = {("GPTBot", "/es/"): 200, ("bingbot", "/llms.txt"): 200}
assert seo_report.blocked("User-agent: *\nAllow: /\n", codes, sitemap) == []
assert seo_report.blocked("User-agent: GPTBot\nDisallow: /\n", codes, sitemap) == ["robots.txt no deja a GPTBot leer /es/"]
assert seo_report.blocked("", {**codes, ("bingbot", "/llms.txt"): 403}, sitemap) == ["bingbot recibe 403 en /llms.txt"]
assert seo_report.blocked("", codes, sitemap.replace(f"{paths[0]}</loc>", "x</loc>")) == [f"{paths[0]} no está en el sitemap"]

# A search is unanswered when only the home page shows for it.
row = lambda query, path, seen, position: {"keys": [query, seo_report.SITE + path], "impressions": seen, "position": position}  # noqa: E731
found = seo_report.unanswered([row("mcp empleo", "/es/", 40, 12.34), row("mcp empleo", "/en/", 5, 30), row("codex", "/es/", 90, 9),
                               row("codex", "/es/blog/x/", 3, 40), row("acme empleo", "/es/empresas/acme/", 70, 4)])
assert found == [("mcp empleo", 45, 12.3)], found

# What someone typed cannot break the table, and a source that fails takes only its section.
assert seo_report.table(("a",), [("x | `y`",)])[2] == "| x \\| 'y' |"


def fails(key):
    raise RuntimeError("1234 visits")


log = io.StringIO()
with contextlib.redirect_stderr(log):
    os.environ["A_KEY"] = "secret-value"
    assert "No se ha podido leer" in "\n".join(seo_report.part("T", "A_KEY", fails, "how"))
    assert "secret-value" not in "\n".join(seo_report.part("T", "A_KEY", fails, "how"))
    assert seo_report.part("T", "A_KEY", lambda key: ["1234 visits"], "how") == ["## T", "", "1234 visits", ""]
    del os.environ["A_KEY"]
    assert seo_report.part("T", "A_KEY", fails, "how") == ["## T", "", "how", ""]
assert "guías publicadas" in seo_report.guides()

# The report is private: the run's log says only how each part went, and the
# issue goes to the private repo with a token that reaches no other.
assert log.getvalue().splitlines() == ["A_KEY: RuntimeError"] * 2 + ["A_KEY: read", "A_KEY: no access"], log.getvalue()
workflow = (ROOT / ".github/workflows/seo.yml").read_text()
assert "GH_REPO: pugarte7/spanish-top-tech-companies-data\n" in workflow
for public in ("GITHUB_STEP_SUMMARY", "GITHUB_OUTPUT", "upload-artifact", "issues: write", "github.token", "GITHUB_TOKEN", "cat ", "tee "):
    assert public not in workflow, f"seo.yml would publish the report: {public}"

print("the search report says what is wrong and what is missing")
