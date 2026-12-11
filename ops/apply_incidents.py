#!/usr/bin/env python3
"""Turn the portal rows from portal_pull.py into the incident history.

    python3 ops/apply_incidents.py IN_DIR [--today YYYY-MM-DD]

Reads IN_DIR/internal.json (and external.json if present) and, for each
of the 7 regions:

1. Writes <INCIDENTS_DIR>/<region>.json (outside the repo, uploaded to Firestore): the reports of this month and the
   two months before it (report id, date, center, types, status, bulletin
   category). No names or descriptions.
   Only the six fields portal_pull.py keeps reach this script; no names,
   phone numbers, descriptions or other personal details are ever saved.
2. Nothing in data/bulletins/ is changed any more. The app works out
   every incident number on a bulletin (counts, KPI cards, charts,
   critical reports, trend, reporting period) from the reports saved
   in Firestore, so the repo files no longer carry incident numbers
   that could disagree with the history.
3. Writes pull-status.json (last pull time) for appmeta/incidentPull.

Prints a summary, including portal center names that matched no JK
center (add them to ops/center-aliases.json) and incident types that are
not in the mapping.
"""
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
    # When each center opened. A report dated before its center opened
    # cannot belong there (the portal may have renamed an older center),
    # so it is not counted at that center: it is kept, flagged and listed
    # in the audit below for someone to check in the portal.
    opened = {rg: {k.strip().lower(): dt.date.fromisoformat(v) for k, v in m.items()}
              for rg, m in (load(os.path.join(ROOT, "ops", "center-open-dates.json"), {}) or {}).items()
              if isinstance(m, dict)}
    audit = {"before_open": {}, "other_region": {}}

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
    unknown_types, unmatched = set(), {}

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

        # 1. <INCIDENTS_DIR>/<region>.json (uploaded to Firestore)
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
                flag = ""
                od = opened.get(region, {}).get(c["name"].strip().lower()) if c else None
                if od and r["date"] < od:
                    audit["before_open"].setdefault((region, c["name"], od.isoformat()), []).append(r["date"])
                    c, flag = None, "before-open"
                elif not c and kind != "external":
                    other = next((rg for rg in REGIONS if rg != region and _matchers[rg](r["jk"])), None)
                    if other:
                        audit["other_region"].setdefault((region, r["jk"], other), 0)
                        audit["other_region"][(region, r["jk"], other)] += 1
                        flag = "other-region:" + other
                    else:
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
                    **({"flag": flag} if flag else {}),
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

    # 2. pull status: when the last pull ran and how it was started, for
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

    if rec_unplaced:
        print(f"REC reports whose Jamatkhana matched no region: {len(rec_unplaced)} names (map them in ops/center-aliases.json)")
    for region, names in sorted(unmatched.items()):
        print(f"unmatched centers in {region}: {', '.join(sorted(names))} (kept as Unassigned rows; map them in ops/center-aliases.json)")
    # Center audit: counts and center names only, never report content.
    for (region, name, od), dates in sorted(audit["before_open"].items()):
        print(f"center audit: {region}: {len(dates)} report(s) at {name} dated before it opened ({od}), "
              f"{min(dates).isoformat()} to {max(dates).isoformat()}; not counted at {name}")
    for (region, name, other), n in sorted(audit["other_region"].items()):
        print(f"center audit: {region}: {n} report(s) at '{name}', which is on the {other} JK List; kept as Unassigned in {region}")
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
