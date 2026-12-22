#!/usr/bin/env python3
"""Tell the search engines behind IndexNow (Bing, Yandex, Naver, Amazon and
others; Google is not one) which pages changed. deploy.yml runs it after a deploy.

    python3 scripts/indexnow.py --dry-run   # list the addresses, send nothing

It reads the built sitemap and sends what changed since yesterday. The company
pages are left out: their visits are being measured until 2027-01-07, and
announcing them would change what is measured.
"""

from __future__ import annotations

import datetime
import json
import re
import sys
import urllib.request

import company_pages
import lib

HOST = "spanishtoptechcompanies.com"
# Public by design: site.py serves it at /<key>.txt, which proves the domain is ours.
KEY = "7d1f0c5b9a3e4826b1c47f60e2d85a93"


def changed(sitemap: str, today: datetime.date) -> list[str]:
    since = (today - datetime.timedelta(days=1)).isoformat()
    trial = tuple(f"https://{HOST}/{lang}/{folder}/" for lang, folder in company_pages.FOLDER.items())
    return [url for url, date in re.findall(r"<loc>([^<]+)</loc><lastmod>([^<]+)</lastmod>", sitemap)
            if date >= since and not url.startswith(trial)]


def main(argv: list[str]) -> int:
    urls = changed((lib.ROOT / "_site" / "sitemap.xml").read_text(encoding="utf-8"), lib.today_utc())
    print("\n".join(urls) or "Nothing changed.")
    if not urls or "--dry-run" in argv:
        return 0
    body = json.dumps({"host": HOST, "key": KEY, "keyLocation": f"https://{HOST}/{KEY}.txt", "urlList": urls})
    request = urllib.request.Request("https://api.indexnow.org/indexnow", data=body.encode(),
                                     headers={"Content-Type": "application/json; charset=utf-8"})
    with urllib.request.urlopen(request, timeout=30) as answer:
        print(f"IndexNow answered {answer.status} for {len(urls)} addresses.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
