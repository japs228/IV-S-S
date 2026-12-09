#!/usr/bin/env python3
"""Validate data/news-items/*.json before the daily news task commits.

Checks: every file is a JSON list, every item has the required fields with
the right types, ids are unique across ALL region files, items the daily task added (they carry
'addedAt') have a 'Dec 7, 2026' style date and a sourceUrl new to their region, categories and
statuses are known, and no region repeats a sourceUrl. Prints the next free
id so the task knows where to continue numbering.

Usage: python3 ops/check_news.py   (run from the repo root; exit 1 on errors)
"""
import glob, json, os, re, sys

CATS = {"national", "local", "weather", "agency", "events"}
STATUSES = {"new", "used", "dismissed"}
REQUIRED = {"id": int, "category": str, "title": str, "summary": str,
            "sourceName": str, "sourceUrl": str, "dateLabel": str,
            "locality": str, "status": str, "usedMonthLabel": str}
DATE_RE = re.compile(r"^([A-Z][a-z]{2,8}\.? \d{1,2}, \d{4})?$")

errors, ids, max_id = [], {}, 0
for path in sorted(glob.glob(os.path.join("data", "news-items", "*.json"))):
    region = os.path.basename(path)[:-5]
    try:
        items = json.load(open(path, encoding="utf-8"))
    except Exception as e:
        errors.append(f"{path}: not valid JSON ({e})"); continue
    if not isinstance(items, list):
        errors.append(f"{path}: top level must be a list"); continue
    urls = {}
    for n, it in enumerate(items):
        where = f"{region}[{n}]"
        for k, t in REQUIRED.items():
            if not isinstance(it.get(k), t):
                errors.append(f"{where}: field '{k}' missing or not {t.__name__}")
        i = it.get("id")
        if isinstance(i, int):
            if i in ids: errors.append(f"{where}: id {i} also used in {ids[i]}")
            ids[i] = where; max_id = max(max_id, i)
        if it.get("category") not in CATS: errors.append(f"{where}: unknown category {it.get('category')!r}")
        if it.get("status") not in STATUSES: errors.append(f"{where}: unknown status {it.get('status')!r}")
        strict = "addedAt" in it  # items written by the daily task; older Muse items are not re-checked
        if strict and isinstance(it.get("dateLabel"), str) and not DATE_RE.match(it["dateLabel"]):
            errors.append(f"{where}: dateLabel {it['dateLabel']!r} should look like 'Dec 7, 2026'")
        u = it.get("sourceUrl")
        if strict and u and u in urls:
            errors.append(f"{where}: sourceUrl repeats {urls[u]} in this region")
        if u: urls.setdefault(u, where)
        if strict and not re.match(r"^\d{4}-\d{2}-\d{2}$", str(it.get("addedAt"))):
            errors.append(f"{where}: addedAt must be YYYY-MM-DD")
        for flag in ("faith", "hateCrime", "report"):
            if flag in it and it[flag] is not True:
                errors.append(f"{where}: {flag} must be true or left out")
        nc = it.get("nearCenters")
        if nc is not None and not (isinstance(nc, list) and all(
                isinstance(c, dict) and isinstance(c.get("id"), int) and isinstance(c.get("miles"), (int, float))
                for c in nc)):
            errors.append(f"{where}: nearCenters must be a list of {{id, name, miles}}")

for e in errors: print("ERROR", e)
print(f"{len(ids)} items, {len(errors)} errors, next free id: {max_id + 1}")
sys.exit(1 if errors else 0)
