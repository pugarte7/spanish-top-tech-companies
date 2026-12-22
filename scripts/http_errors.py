#!/usr/bin/env python3
"""Read Lambda's anonymous HTTP 4xx counts for the last N complete minutes."""
import argparse
from collections import Counter
import json
import subprocess
import time

TABLE = "stc-cache"


def counts(start, stop):
    total = Counter()
    for first in range(start, stop, 100):
        keys = [{"k": {"S": f"http4:v1:{m}"}} for m in range(first, min(first + 100, stop))]
        request = {TABLE: {"Keys": keys, "ConsistentRead": True}}
        for attempt in range(5):
            result = json.loads(subprocess.check_output([
                "aws", "dynamodb", "batch-get-item", "--region", "eu-south-2",
                "--request-items", json.dumps(request), "--output", "json",
            ]))
            for item in result["Responses"].get(TABLE, []):
                total.update({k: int(v["N"]) for k, v in item.items() if k not in ("k", "expires")})
            request = result.get("UnprocessedKeys")
            if not request:
                break
            time.sleep(0.1 * 2 ** attempt)
        else:
            raise SystemExit("Some counter keys were unavailable. Try a shorter interval.")
    return total


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--minutes", type=int, default=60)
    args = parser.parse_args()
    if not 1 <= args.minutes <= 7 * 1440:
        parser.error("Choose between 1 and 10080 minutes")
    end = int(time.time() // 60)
    totals = counts(end - args.minutes, end)
    print(f"{sum(totals.values())} counted 4xx responses in {args.minutes} complete minutes")
    for group, n in totals.most_common():
        print(f"{n:7d}  {group}")
