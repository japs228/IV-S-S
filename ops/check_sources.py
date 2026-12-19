#!/usr/bin/env python3
"""Check every News Source link once a day and record whether it works.

Reads every document in the Firestore `newssources` collection, opens its
URL, and writes the result back onto the document as `linkCheck`:

    linkCheck = {
      "status":    "ok" | "broken" | "unverifiable",
      "code":      HTTP status (0 when the request never got an answer),
      "detail":    short reason shown in the app's tooltip,
      "checkedAt": "2026-12-19T13:00:05Z",
      "url":       the URL that was checked (the app ignores the result
                   once someone edits the link),
    }

Setup → News Sources shows this as a pill: Verified (ok), Not working
(broken) or Can't verify (unverifiable). "Unverifiable" covers links no
script can judge: X / Twitter accounts, which need a sign-in, and sites
that refuse automated requests (401, 403, 429) while still working in a
browser. A feed URL (kind feed-*) must also return something that looks
like a feed (RSS, Atom or JSON), so a page that loads but serves an error
page instead of the feed is reported as not working.

Each distinct URL is fetched once per run, even if several regions share it.

Needs FIREBASE_SERVICE_ACCOUNT (the JSON key of a Firebase service
account) in the environment. `--dry-run` checks the links and prints the
results without writing to Firestore.

Usage: python3 ops/check_sources.py [--dry-run]
"""
import concurrent.futures as cf
import datetime as dt
import json
import os
import sys
import urllib.parse

import requests

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36 IVSourceCheck/1.0")
TIMEOUT = 20
X_HOSTS = {"x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"}


def host_of(url):
    try:
        return (urllib.parse.urlparse(url).hostname or "").lower()
    except ValueError:
        return ""


def looks_like_feed(body):
    head = body[:4000].lstrip().lower()
    return ("<rss" in head or "<feed" in head or "<rdf" in head
            or head.startswith("{") or head.startswith("["))


def check(url, kind):
    url = (url or "").strip()
    kind = (kind or "").strip().lower()   # data files use feed-local / x / page; the app's form uses RSS FEED / X / PAGE
    if not url.lower().startswith(("http://", "https://")):
        return {"status": "broken", "code": 0, "detail": "Not a web address"}
    if host_of(url) in X_HOSTS or kind == "x":
        return {"status": "unverifiable", "code": 0, "detail": "X accounts need a sign-in, so they can't be checked automatically"}
    try:
        r = requests.get(url, headers={"User-Agent": UA, "Accept": "*/*"},
                         timeout=TIMEOUT, allow_redirects=True)
    except requests.exceptions.SSLError:
        return {"status": "broken", "code": 0, "detail": "Security certificate error"}
    except requests.exceptions.Timeout:
        return {"status": "broken", "code": 0, "detail": "No answer within %d seconds" % TIMEOUT}
    except requests.exceptions.RequestException as e:
        return {"status": "broken", "code": 0, "detail": ("Could not connect: " + type(e).__name__)[:140]}
    code = r.status_code
    if code in (401, 403, 429):
        return {"status": "unverifiable", "code": code, "detail": "Site blocks automated checks (HTTP %d)" % code}
    if code >= 400:
        return {"status": "broken", "code": code, "detail": "HTTP %d" % code}
    if kind.startswith(("feed", "rss")) and not looks_like_feed(r.text):
        return {"status": "broken", "code": code, "detail": "Page loads but is not a news feed"}
    return {"status": "ok", "code": code, "detail": "HTTP %d" % code}


def main():
    dry = "--dry-run" in sys.argv[1:]
    key = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "")
    if not key:
        sys.exit("FIREBASE_SERVICE_ACCOUNT is not set (add it as a repository secret).")
    import firebase_admin
    from firebase_admin import credentials, firestore
    firebase_admin.initialize_app(credentials.Certificate(json.loads(key)))
    db = firestore.client()

    docs = list(db.collection("newssources").stream())
    jobs = {}
    for d in docs:
        s = d.to_dict() or {}
        if s.get("retired"):
            continue  # removed on Setup → News Sources; kept for history, not checked
        k = ((s.get("url") or "").strip(), s.get("kind") or "")
        jobs.setdefault(k, []).append(d.reference)

    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    results = {}
    with cf.ThreadPoolExecutor(max_workers=12) as ex:
        futs = {ex.submit(check, u, kind): (u, kind) for (u, kind) in jobs}
        for f in cf.as_completed(futs):
            results[futs[f]] = f.result()

    counts = {"ok": 0, "broken": 0, "unverifiable": 0}
    lines = []
    batch, n = db.batch(), 0
    for k, refs in jobs.items():
        res = dict(results[k], checkedAt=now, url=k[0])
        counts[res["status"]] += len(refs)
        if res["status"] != "ok":
            lines.append("| %s | %s | %s |" % (res["status"], k[0] or "(empty)", res["detail"]))
        for ref in refs:
            if dry:
                continue
            batch.update(ref, {"linkCheck": res})
            n += 1
            if n % 400 == 0:
                batch.commit(); batch = db.batch()
    if not dry and n % 400:
        batch.commit()

    summary = ["## News source link check (%s)" % now, "",
               "%d active sources, %d distinct links: %d verified, %d not working, %d can't verify%s." % (
                   sum(len(v) for v in jobs.values()), len(jobs), counts["ok"], counts["broken"], counts["unverifiable"],
                   " (dry run, nothing written)" if dry else ""), ""]
    if lines:
        summary += ["| Result | Link | Why |", "|---|---|---|"] + sorted(lines)
    text = "\n".join(summary)
    print(text)
    out = os.environ.get("GITHUB_STEP_SUMMARY")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(text + "\n")


if __name__ == "__main__":
    main()
