#!/usr/bin/env python3
"""Turn the portal rows from portal_pull.py into bulletin data.

    python3 ops/apply_incidents.py IN_DIR [--today YYYY-MM-DD]

Reads IN_DIR/internal.json (and external.json if present) and, for each
of the 7 regions:

1. Writes <INCIDENTS_DIR>/<region>.json (outside the repo, uploaded to Firestore): the reports of this month and the
   two months before it (report id, date, center, types, status, bulletin
   category). No names or descriptions.
   Only the six fields portal_pull.py keeps reach this script; no names,
   phone numbers, descriptions or other personal details are ever saved.
2. Updates the incident numbers in data/bulletins/<region>.json for two
   bulletins: the one reporting last month (monthKey = this month) and
   the one reporting this month so far (monthKey = next month, created
   blank if it does not exist yet). Only these fields change: the
   center x category counts (of the reports that start out in the
   bulletin: the critical ones, see CRITICAL_TYPES), reportingPeriod, sources, and the trend
   values and its first stat. Written sections (at a glance, insights,
   critical incidents, patterns, actions, news) are left alone.
3. If anything changed, stamps data/sync-status.json so the app's
   Update button picks it up.

Prints a summary, including portal center names that matched no JK
center (add them to ops/center-aliases.json) and incident types that are
not in the mapping.
"""
import copy
import datetime as dt
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Where the per-report incident files go. They are NOT part of the repo
# (the repo is public): the workflow points this at a temporary folder
# and ops/incidents_to_firestore.py uploads them to the app's private
# Firestore database, then the folder is deleted.
INC_DIR = os.environ.get("INCIDENTS_DIR") or os.path.join(os.sep, "tmp", "ivss-incidents")
REGIONS = ["central", "florida", "midwest", "northeast", "southeast", "southwest", "west"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]
MSHORT = [m[:3] for m in MONTHS]

# Bulletin grid columns: 0 Suspicious activity, 1 Property, 2 Medical,
# 3 Theft / vandalism, 4 Assault. A report with several types is counted
# once, in the first column of this priority list that one of its types maps to.
TYPE_TO_COL = {
    "bullying": 4,
    "verbal altercation / abuse": 4,
    "physical altercation / abuse": 4,
    "break-in / theft": 3,
    "suspicious person / suspicious vehicle / suspicious activity": 0,
    "facility issue / property damage": 1,
    "motor vehicle / parking lot incident": 1,
    "medical incident / injury": 2,
}
PRIORITY = [4, 3, 0, 1, 2]
# Which reports a bulletin's counts start with. Keep in step with
# INC_CRITICAL_TYPES / INC_DEFAULT_ALL in index.html: critical reports
# are in the bulletin on their own, other reports only once someone adds
# them on the Analytics page's Incident reports tab (those hand-made
# choices live in the app, which rebuilds the counts from them).
CRITICAL_TYPES = {"physical altercation / abuse", "break-in / theft", "specialized incident"}
DEFAULT_ALL = False


def starts_included(types):
    return DEFAULT_ALL or any(t.lower() in CRITICAL_TYPES for t in types)
COL_LABEL = ["Suspicious activity", "Property", "Medical", "Theft / vandalism", "Assault"]
# Types that are real reports but sit outside the five grid columns.
OUTSIDE_GRID = {"external visitor", "specialized incident", "animal / insect control",
                "fire / fire alarm / smoke detector triggered", "other"}


def load(path, default=None):
    try:
        with open(path) as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write("\n")


def parse_date(s):
    m = re.match(r"([A-Za-z]+) (\d{1,2}), (\d{4})", s or "")
    if not m:
        return None
    try:
        return dt.date(int(m.group(3)), MONTHS.index(m.group(1).capitalize()) + 1, int(m.group(2)))
    except ValueError:
        return None


def month_add(y, m, n):
    i = y * 12 + (m - 1) + n
    return i // 12, i % 12 + 1


def mkey(y, m):
    return f"{y:04d}-{m:02d}"


def split_types(s):
    return [t.strip() for t in (s or "").split(",") if t.strip()]


def grid_col(types):
    cols = {TYPE_TO_COL[t.lower()] for t in types if t.lower() in TYPE_TO_COL}
    for c in PRIORITY:
        if c in cols:
            return c
    return None


def norm(s):
    s = re.sub(r"\s*\(.*?\)\s*$", "", s or "").strip().lower()
    return re.sub(r"\s+", " ", s)


def center_matcher(region, jk, aliases):
    by_name = {}
    for c in jk:
        by_name.setdefault(c["name"].strip().lower(), c)
    by_norm = {}
    for c in jk:
        by_norm.setdefault(norm(c["name"]), c)
    amap = aliases.get(region, {})

    def match(portal_name):
        if portal_name in amap:
            return by_name.get(amap[portal_name].strip().lower())
        return by_name.get(portal_name.strip().lower()) or by_norm.get(norm(portal_name))
    return match


def period_label(y, m, upto):
    last = (dt.date(*month_add(y, m, 1), 1) - dt.timedelta(days=1)).day
    if upto and upto < last:
        return f"{MSHORT[m-1]} 1–{upto}, {y} (to date)"
    return f"{MSHORT[m-1]} 1–{last}, {y}"


def blank_payload(template, region_name, y, m, jk):
    """A new bulletin (monthKey y-m, reporting the month before) in the
    same shape as the region's existing ones, with the written sections empty."""
    p = copy.deepcopy(template) if template else {}
    p.update({
        "regionName": region_name,
        "monthLabel": f"{MONTHS[m-1]} {y}",
        "atAGlance": "",
        "actions": [{"due": "", "owner": "", "text": ""}],
        "critical": [],
        "insights": [],
        "patterns": [],
        "noteworthy": [{"body": "", "dateBadge": "", "risk": "Monitor", "tags": "", "title": "", "why": ""}],
        "newsChips": ["", "", ""],
    })
    p["calendar"] = []
    for i in range(3):
        cy, cm = month_add(y, m, i)
        label = MONTHS[cm-1].upper() + ("" if cy == y else f" {cy}")
        p["calendar"].append({"items": [{"date": "", "text": ""}], "month": label})
    p.setdefault("criticalNote", "Internal figures are preliminary, pending regional lead confirmation.")
    p["centers"] = [{"counts": [0]*5, "jkId": c["id"], "metro": c.get("metro", ""), "name": c["name"]} for c in jk]
    p["trend"] = {"labelA": "", "labelB": "", "stats": [{"big": "", "caption": ""}], "title":
                  "Internal incident reports — regional incident portal", "valueA": 0, "valueB": 0}
    return p


def main(in_dir, today):
    internal = load(os.path.join(in_dir, "internal.json"))
    if not internal or not internal.get("rows"):
        sys.exit("internal.json is missing or has no rows; nothing changed")
    external = load(os.path.join(in_dir, "external.json"), {"rows": []}) or {"rows": []}
    rec = load(os.path.join(in_dir, "rec.json"), {"rows": []}) or {"rows": []}
    # Every report is counted once. A report ID can show up in more than
    # one list (the portal lists some reports as both internal and
    # external): the internal list wins, then external, then REC, and a
    # repeated ID inside one list is kept once.
    _seen = set()
    for data in (internal, external, rec):
        kept = []
        for r in data.get("rows", []):
            if len(r) >= 2 and r[1] not in _seen:
                _seen.add(r[1])
                kept.append(r)
        data["rows"] = kept
    # The REC list has no Region column: find each report's region from
    # its Jamatkhana, using the JK Lists and center aliases.
    _al = load(os.path.join(ROOT, "ops", "center-aliases.json"), {})
    _matchers = {rg: center_matcher(rg, load(os.path.join(ROOT, "data", "jkcenters", rg + ".json"), []), _al)
                 for rg in REGIONS}
    rec_unplaced = set()
    for r in rec.get("rows", []):
        if len(r) >= 6 and not (r[2] or "").strip():
            hit = next((rg for rg in REGIONS if _matchers[rg](r[3])), None)
            if hit:
                r[2] = hit
            else:
                rec_unplaced.add(r[3])
    aliases = load(os.path.join(ROOT, "ops", "center-aliases.json"), {})

    cy, cm = today.year, today.month
    # Every month the portal returned (its whole history), plus the last
    # three months even when they had no reports. Older months already in
    # the file and not returned this time are kept as they are.
    keep = {mkey(*month_add(cy, cm, -i)) for i in (2, 1, 0)}
    for data in (internal, external, rec):
        for r in data.get("rows", []):
            d = parse_date(r[0]) if r else None
            if d:
                keep.add(mkey(d.year, d.month))
    keep = sorted(keep)
    unknown_types, unmatched, changed_regions = set(), {}, []

    def rows_for(data, region):
        out = []
        for r in data.get("rows", []):
            if len(r) < 6 or (r[2] or "").strip().lower() != region:
                continue
            d = parse_date(r[0])
            if not d:
                continue
            out.append({"date": d, "id": r[1], "jk": r[3], "types": split_types(r[4]), "status": r[5]})
        return out

    for region in REGIONS:
        jk = load(os.path.join(ROOT, "data", "jkcenters", region + ".json"), [])
        match = center_matcher(region, jk, aliases)
        ints, exts, recs = rows_for(internal, region), rows_for(external, region), rows_for(rec, region)

        # 1. data/incidents/<region>.json
        inc_path = os.path.join(INC_DIR, region + ".json")
        inc = load(inc_path, {}) or {}
        months = inc.get("months", {})
        for k in keep:
            months[k] = {"internal": [], "external": [], "rec": []}
        for kind, rows in (("internal", ints), ("external", exts), ("rec", recs)):
            for r in rows:
                k = mkey(r["date"].year, r["date"].month)
                if k not in keep:
                    continue
                c = match(r["jk"])
                if not c and kind != "external":
                    unmatched.setdefault(region, set()).add(r["jk"])
                for t in r["types"]:
                    if t.lower() not in TYPE_TO_COL and t.lower() not in OUTSIDE_GRID:
                        unknown_types.add(t)
                col = grid_col(r["types"]) if kind == "internal" else None
                months[k][kind].append({
                    "id": r["id"], "date": r["date"].isoformat(), "portalCenter": r["jk"],
                    "center": c["name"] if c else "", "jkId": c["id"] if c else None,
                    "types": r["types"], "status": r["status"],
                    "category": COL_LABEL[col] if col is not None else "",
                })
        for k in keep:
            for kind in ("internal", "external", "rec"):
                months[k][kind].sort(key=lambda x: (x["date"], x["id"]), reverse=True)
            by_cat = [0] * 5
            for x in months[k]["internal"]:
                if x["category"]:
                    by_cat[COL_LABEL.index(x["category"])] += 1
            months[k]["summary"] = {"internal": len(months[k]["internal"]),
                                    "external": len(months[k]["external"]),
                                    "rec": len(months[k]["rec"]),
                                    "byCategory": by_cat, "categories": COL_LABEL}
        months = {k: months[k] for k in sorted(months)}
        new_inc = {"region": region, "source": "regional incident portal (read only)", "months": months}
        old_inc_cmp = {k: v for k, v in inc.items() if k != "pulledAt"}
        if old_inc_cmp != new_inc:
            new_inc["pulledAt"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            save(inc_path, dict(new_inc))

        def internal_total(k):
            return len(months.get(k, {}).get("internal", []))

        # 2. bulletins: reporting last month and this month so far
        b_path = os.path.join(ROOT, "data", "bulletins", region + ".json")
        bulletins = load(b_path, []) or []
        orig = copy.deepcopy(bulletins)
        template = bulletins[-1]["payload"] if bulletins else None
        region_name = (template or {}).get("regionName") or region.capitalize()
        for ry, rm in (month_add(cy, cm, -1), (cy, cm)):
            rkey = mkey(ry, rm)
            by, bm = month_add(ry, rm, 1)
            bkey = mkey(by, bm)
            entry = next((e for e in bulletins if e.get("monthKey") == bkey), None)
            if entry is None:
                entry = {"monthKey": bkey, "monthLabel": f"{MONTHS[bm-1]} {by}",
                         "payload": blank_payload(template, region_name, by, bm, jk)}
                bulletins.append(entry)
            p = entry["payload"]
            month_rows = months.get(rkey, {}).get("internal", [])
            # Counts: every JK center row gets fresh counts; centers the
            # portal names that are not on the JK List become their own
            # Unassigned rows; old rows that are not JK centers are dropped.
            rows = [c for c in p.get("centers", []) if c.get("jkId")]
            have = {c["jkId"] for c in rows}
            for c in jk:
                if c["id"] not in have:
                    rows.append({"counts": [0]*5, "jkId": c["id"], "metro": c.get("metro", ""), "name": c["name"]})
                    have.add(c["id"])
            for c in rows:
                c["counts"] = [0]*5
            extra = {}
            for r in month_rows:
                col = COL_LABEL.index(r["category"]) if r["category"] else None
                if col is None or not starts_included(r["types"]):
                    continue
                target = next((c for c in rows if r["jkId"] and c["jkId"] == r["jkId"]), None)
                if target is None:
                    name = re.sub(r"\s*\(.*?\)\s*$", "", r["portalCenter"]).strip() or "Unknown"
                    target = extra.setdefault(name, {"counts": [0]*5, "metro": "Unassigned", "name": name})
                target["counts"][col] += 1
            p["centers"] = rows + list(extra.values())
            current = (ry, rm) == (cy, cm)
            p["reportingPeriod"] = period_label(ry, rm, today.day if current else None)
            py_, pm_ = month_add(ry, rm, -1)
            a, b = internal_total(mkey(py_, pm_)), len(month_rows)
            end_label = p["reportingPeriod"].replace(" (to date)", "").split("–", 1)[1].strip()
            p["sources"] = (f"regional incident portal ({MSHORT[pm_-1]} 1, {py_} – {MSHORT[rm-1]} {end_label}) "
                            f"— {MONTHS[rm-1]} reports in detail; {MONTHS[pm_-1]} totals for trend comparison. "
                            f"Figures are as reported in the portal" + (", month to date." if current else "."))
            t = p.setdefault("trend", {})
            t["labelA"], t["labelB"] = f"{MONTHS[pm_-1]} {py_}", f"{MONTHS[rm-1]} {ry}"
            t["valueA"], t["valueB"] = a, b
            stats = t.setdefault("stats", [])
            if not stats:
                stats.append({"big": "", "caption": ""})
            if a > 0:
                pct = round((b - a) / a * 100)
                word = "drop" if pct < 0 else ("rise" if pct > 0 else "no change")
                stats[0] = {"big": f"{pct:+d}%" if pct else "0%", "caption":
                            f"{word} in internal reports from {MONTHS[pm_-1]} ({a}) to {MONTHS[rm-1]} ({b})"
                            + (" so far." if current else ".")}
        if bulletins != orig:
            bulletins.sort(key=lambda e: e.get("monthKey", ""))
            save(b_path, bulletins)
            changed_regions.append(region)

    # 3. pull status: when the last pull ran and how it was started, for
    # the app's "Last updated" line. Written on every successful pull.
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    trig = os.environ.get("PULL_TRIGGER", "")
    save(os.path.join(INC_DIR, "pull-status.json"), {
        "lastPulledAt": now,
        "trigger": "manual" if trig == "workflow_dispatch" else ("automatic" if trig == "schedule" else "manual"),
        "firstMonth": keep[0], "lastMonth": keep[-1],
        "internalReports": len(internal.get("rows", [])), "externalReports": len(external.get("rows", [])),
        "recReports": len(rec.get("rows", [])),
    })

    # 4. sync status
    if changed_regions:
        sp = os.path.join(ROOT, "data", "sync-status.json")
        s = load(sp, {"areas": {}, "version": 1})
        now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        s.setdefault("areas", {})["bulletins"] = now
        s["updatedAt"] = now
        save(sp, s)

    print("bulletins changed:", ", ".join(changed_regions) or "none")
    if rec_unplaced:
        print(f"REC reports whose Jamatkhana matched no region: {len(rec_unplaced)} names (map them in ops/center-aliases.json)")
    for region, names in sorted(unmatched.items()):
        print(f"unmatched centers in {region}: {', '.join(sorted(names))} (kept as Unassigned rows; map them in ops/center-aliases.json)")
    if unknown_types:
        print("incident types not in the mapping (not counted in the grid):", ", ".join(sorted(unknown_types)))


if __name__ == "__main__":
    args = sys.argv[1:]
    from zoneinfo import ZoneInfo
    today = dt.datetime.now(ZoneInfo("America/Chicago")).date()
    if "--today" in args:
        i = args.index("--today")
        today = dt.date.fromisoformat(args[i + 1])
        del args[i:i + 2]
    main(args[0] if args else "/tmp/portal", today)
