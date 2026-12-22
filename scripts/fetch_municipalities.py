#!/usr/bin/env python3
"""Writes api/_municipalities.json: every municipality of Spain by region.

The names come from INE's official list, one spreadsheet a year. A region is
read as its code in data.json; official names in two languages are kept as
"Alicante/Alacant", and "Hospitalet de Llobregat, L'" as it is written on a
map. api/_classify.js reads the file to place a posting.

    python3 scripts/fetch_municipalities.py            # downloads the list
    python3 scripts/fetch_municipalities.py list.xlsx  # reads a copy
"""
import io
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

URL = "https://www.ine.es/daco/daco42/codmun/diccionario26.xlsx"
OUT = Path(__file__).resolve().parent.parent / "api" / "_municipalities.json"
# INE's code of each autonomous community.
REGIONS = dict(zip((f"{n:02}" for n in range(1, 20)),
                   "AN AR AS IB CN CB CL CM CT VC EX GA MD MU NC PV RI CE ML".split()))
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def rows(blob):
    book = zipfile.ZipFile(io.BytesIO(blob))
    shared = ["".join(t.text or "" for t in item.iter(f"{NS}t"))
              for item in ET.fromstring(book.read("xl/sharedStrings.xml"))]
    for row in ET.fromstring(book.read("xl/worksheets/sheet1.xml")).iter(f"{NS}row"):
        yield [shared[int(c.find(f"{NS}v").text)] if c.get("t") == "s" else "".join(c.itertext()) for c in row]


def written(name):
    """ "Hospitalet de Llobregat, L'" is "L'Hospitalet de Llobregat"."""
    found = re.fullmatch(r"(.+), (\S+)", name.strip())
    if not found:
        return name.strip()
    rest, article = found.groups()
    return article + ("" if article.endswith("'") else " ") + rest


def main():
    if len(sys.argv) > 1:
        blob = Path(sys.argv[1]).read_bytes()
    else:
        with urllib.request.urlopen(URL, timeout=60) as answer:
            blob = answer.read()
    regions = {}
    for row in rows(blob):
        if len(row) == 5 and row[0] in REGIONS:
            regions.setdefault(REGIONS[row[0]], []).append("/".join(written(n) for n in row[4].split("/")))
    total = sum(map(len, regions.values()))
    if len(regions) != 19 or total < 8000:
        sys.exit(f"INE's list looks different: {len(regions)} regions, {total} municipalities")
    lines = [f'  "{code}": {json.dumps("|".join(sorted(names)), ensure_ascii=False)}' for code, names in sorted(regions.items())]
    OUT.write_text("{\n" + ",\n".join(lines) + "\n}\n", encoding="utf-8")
    print(f"{total} municipalities in {len(regions)} regions, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
