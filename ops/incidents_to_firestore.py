#!/usr/bin/env python3
"""Upload the incident files from apply_incidents.py to Firestore.

    python3 ops/incidents_to_firestore.py INCIDENTS_DIR

Needs the FIREBASE_SERVICE_ACCOUNT environment variable (a repository
secret) holding the JSON key of a Firebase service account for project
iv-ss-992e5. Writes:

- incidents/{slot}_{YYYY-MM}: one doc per region and month with
  {slot, region, monthKey, internal: [...], external: [...], rec: [...], summary,
  updatedAt}. Each report has only id, date, center, types, status and
  bulletin category (no names, phone numbers or descriptions).
- appmeta/incidentPull: {lastPulledAt, trigger ("automatic"|"manual"),
  firstMonth, lastMonth, internalReports, externalReports, recReports} for the app's
  "Last updated" line.

Firestore rules let only signed-in users with a role read these (regional
users only their own region); nobody can write them from the app.
"""
import json
import os
import sys

import firebase_admin
from firebase_admin import credentials, firestore

SLOTS = {"central": 1, "midwest": 2, "northeast": 3, "southeast": 4,
         "southwest": 5, "west": 6, "florida": 7}


def main(in_dir):
    key = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "")
    if not key:
        sys.exit("FIREBASE_SERVICE_ACCOUNT is not set (add it as a repository secret).")
    firebase_admin.initialize_app(credentials.Certificate(json.loads(key)))
    db = firestore.client()
    batch, n, docs = db.batch(), 0, 0
    written = set()
    for region, slot in SLOTS.items():
        path = os.path.join(in_dir, region + ".json")
        if not os.path.exists(path):
            continue
        with open(path) as f:
            data = json.load(f)
        for mkey, month in data.get("months", {}).items():
            batch.set(db.collection("incidents").document(f"{slot}_{mkey}"), {
                "slot": slot, "region": region, "monthKey": mkey,
                "internal": month.get("internal", []), "external": month.get("external", []),
                "rec": month.get("rec", []),
                "summary": month.get("summary", {}), "updatedAt": firestore.SERVER_TIMESTAMP,
            })
            written.add(f"{slot}_{mkey}")
            n += 1
            docs += 1
            if n >= 400:
                batch.commit()
                batch, n = db.batch(), 0
    # Each pull rewrites whole month docs, so re-running never adds a
    # report twice. A month doc from an earlier pull that this pull did not
    # produce (its reports moved or were removed in the portal) is
    # emptied, so no stale report is left behind and counted.
    cleared = 0
    for snap in db.collection("incidents").select([]).stream():
        if snap.id not in written:
            batch.set(snap.reference, {"internal": [], "external": [], "rec": [],
                                       "summary": {"internal": 0, "external": 0, "rec": 0,
                                                   "byCategory": [0, 0, 0, 0, 0]},
                                       "updatedAt": firestore.SERVER_TIMESTAMP}, merge=True)
            cleared += 1
            n += 1
            if n >= 400:
                batch.commit()
                batch, n = db.batch(), 0
    if cleared:
        print(f"firestore: {cleared} month docs emptied (no longer in the portal)")
    status_path = os.path.join(in_dir, "pull-status.json")
    if os.path.exists(status_path):
        with open(status_path) as f:
            status = json.load(f)
        batch.set(db.collection("appmeta").document("incidentPull"), status)
    batch.commit()
    print(f"firestore: {docs} region-month docs written")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/ivss-incidents")
