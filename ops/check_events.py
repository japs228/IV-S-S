#!/usr/bin/env python3
"""Validate data/events/upcoming.json before the daily news task commits.

The Analytics page lists these events under "Upcoming events to plan for".
Checks: the file is a JSON list, each event has the required fields with the
right types, ids are unique, dates are YYYY-MM-DD with end on or after start,
type, regions and priority are known values, and every event that is not a
fixed calendar date carries a source link.

Usage: python3 ops/check_events.py   (run from the repo root; exit 1 on errors)
"""
import json, os, re, sys

PATH = os.path.join("data", "events", "upcoming.json")
TYPES = {"protest", "election", "religious", "gathering", "government", "anniversary"}
REGIONS = {"all", "central", "florida", "midwest", "northeast", "southeast", "southwest", "west"}
REQUIRED = {"id": str, "title": str, "type": str, "start": str, "regions": list,
            "places": str, "note": str, "why": str, "sourceName": str, "sourceUrl": str}
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

errors = []
try:
    events = json.load(open(PATH, encoding="utf-8"))
except Exception as e:
    print(f"ERROR {PATH}: not valid JSON ({e})"); sys.exit(1)
if not isinstance(events, list):
    print(f"ERROR {PATH}: top level must be a list"); sys.exit(1)

ids = {}
for n, ev in enumerate(events):
    where = f"[{n}] {ev.get('id', '?')}"
    for k, t in REQUIRED.items():
        if not isinstance(ev.get(k), t):
            errors.append(f"{where}: field '{k}' missing or not {t.__name__}")
    i = ev.get("id")
    if i in ids: errors.append(f"{where}: id repeats {ids[i]}")
    ids[i] = where
    if ev.get("type") not in TYPES: errors.append(f"{where}: unknown type {ev.get('type')!r}")
    for f in ("start", "end"):
        if f in ev and not DATE.match(str(ev[f])): errors.append(f"{where}: {f} must be YYYY-MM-DD")
    if "end" in ev and DATE.match(str(ev.get("start"))) and str(ev["end"]) < str(ev["start"]):
        errors.append(f"{where}: end is before start")
    regs = ev.get("regions") or []
    bad = [r for r in regs if r not in REGIONS]
    if bad or not regs: errors.append(f"{where}: regions must be ['all'] or region keys, got {regs!r}")
    for k in (ev.get("placesByRegion") or {}):
        if k not in REGIONS - {"all"}: errors.append(f"{where}: placesByRegion has unknown region {k!r}")
    if ev.get("priority", "normal") not in ("high", "normal"): errors.append(f"{where}: priority must be high or normal")
    if ev.get("type") not in ("religious", "gathering") and not ev.get("sourceUrl"):
        errors.append(f"{where}: needs a sourceUrl")
    if ev.get("sourceUrl") and not str(ev["sourceUrl"]).startswith("https://"):
        errors.append(f"{where}: sourceUrl must start with https://")

for e in errors: print("ERROR", e)
print(f"{len(events)} events, {len(errors)} errors")
sys.exit(1 if errors else 0)
