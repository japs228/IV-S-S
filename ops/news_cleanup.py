"""Removes old News feed items that nobody used, to keep the database tidy.

    python3 ops/news_cleanup.py             # dry run: lists what would go
    python3 ops/news_cleanup.py --delete    # actually deletes those items

An item in the `newsitems` collection is removed only when ALL of these hold:

  * its status is "dismissed" or "pending" (never added to a bulletin);
  * it has no `inBulletins` record and no `usedMonth`;
  * its headline is not in any bulletin of any region, draft or approved,
    and not among the National "Push to regions" items;
  * its story date is more than KEEP_DAYS (default 60) days ago, and it
    has not been touched (dismissed, restored, edited) in that time
    either. Items with no story date are kept if they came from the
    region's news file, so the app will not add them back.

Bulletins hold their own copy of every story they print, so removing a
feed item never changes a bulletin. The app only tops up news-file items
dated within the same window (see topUpNewsItems in index.html), so a
removed item does not come back as pending.

Needs FIREBASE_SERVICE_ACCOUNT (the JSON key of a Firebase service
account). Writes a Markdown report to GITHUB_STEP_SUMMARY when set.
"""

import datetime as dt
import json
import os
import sys

KEEP_DAYS = int(os.environ.get("NEWS_KEEP_DAYS", "60") or 60)
REGIONS = {1: "Central", 2: "Midwest", 3: "Northeast", 4: "Southeast",
           5: "Southwest", 6: "West", 7: "Florida"}


def norm(title):
    return " ".join(str(title or "").split()).lower()


def bulletin_titles(bulletin):
    """Every headline a bulletin prints, in any section."""
    out = set()
    for key in ("stories", "chips", "insights", "actions"):
        for entry in bulletin.get(key) or []:
            if isinstance(entry, dict):
                for field in ("title", "h"):
                    if entry.get(field):
                        out.add(norm(entry[field]))
    return out


def national_titles(doc):
    out = set()
    items = (doc or {}).get("items") or {}
    for it in (items.values() if isinstance(items, dict) else items):
        if isinstance(it, dict) and it.get("title"):
            out.add(norm(it["title"]))
    return out


def to_date(value):
    """updatedAt is a Firestore timestamp; older items may have none."""
    if value is None:
        return None
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, (int, float)):
        return dt.datetime.fromtimestamp(value / 1000, dt.timezone.utc).date()
    try:
        return dt.date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def why_kept(item, used_titles, cutoff):
    """None when the item can be removed, otherwise the reason it stays."""
    status = item.get("status") or "pending"
    if status not in ("dismissed", "pending"):
        return "used"
    if item.get("inBulletins") or str(item.get("usedMonth") or "").strip():
        return "used"
    if norm(item.get("title")) in used_titles:
        return "in a bulletin"
    story = str(item.get("dateISO") or "")[:10]
    if story:
        if story >= cutoff.isoformat():
            return "recent"
    elif item.get("seedId"):
        return "no date"
    touched = to_date(item.get("updatedAt"))
    if touched and touched >= cutoff:
        return "recent"
    return None


def plan(news, bulletins, national, today):
    """Splits news items into (remove, kept_counts). Pure, for testing."""
    cutoff = today - dt.timedelta(days=KEEP_DAYS)
    used = set(national_titles(national))
    for b in bulletins:
        used |= bulletin_titles(b)
    remove, kept = [], {}
    for item in news:
        reason = why_kept(item, used, cutoff)
        if reason:
            kept[reason] = kept.get(reason, 0) + 1
        else:
            remove.append(item)
    return remove, kept, cutoff


def report(remove, kept, cutoff, total, deleting):
    lines = [f"## News cleanup ({'deleted' if deleting else 'dry run, nothing deleted'})", "",
             f"Keeps {KEEP_DAYS} days: items dated before {cutoff.isoformat()} that were "
             "dismissed or never added to a bulletin.", "",
             f"**{len(remove)} of {total} items {'removed' if deleting else 'would be removed'}.** "
             "Kept: " + (", ".join(f"{n} {k}" for k, n in sorted(kept.items())) or "none") + ".", ""]
    if remove:
        lines += ["| Region | Status | Date | Headline |", "|---|---|---|---|"]
        for it in sorted(remove, key=lambda x: (x.get("slot") or 0, str(x.get("dateISO") or ""))):
            title = str(it.get("title") or "").replace("|", "/")[:110]
            lines.append(f"| {REGIONS.get(it.get('slot'), it.get('slot'))} | {it.get('status') or 'pending'} "
                         f"| {it.get('dateISO') or '-'} | {title} |")
    return "\n".join(lines) + "\n"


def main():
    deleting = "--delete" in sys.argv[1:]
    key = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "")
    if not key:
        sys.exit("FIREBASE_SERVICE_ACCOUNT is not set (add it as a repository secret).")
    import firebase_admin
    from firebase_admin import credentials, firestore
    firebase_admin.initialize_app(credentials.Certificate(json.loads(key)))
    db = firestore.client()

    news = []
    for d in db.collection("newsitems").stream():
        item = d.to_dict() or {}
        item["_ref"] = d.reference
        news.append(item)
    bulletins = [d.to_dict() or {} for d in db.collection("bulletins").stream()]
    nat = db.collection("regionmeta").document("national").get()
    national = nat.to_dict() if nat.exists else {}

    remove, kept, cutoff = plan(news, bulletins, national, dt.date.today())
    text = report(remove, kept, cutoff, len(news), deleting)
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text)

    if deleting and remove:
        for i in range(0, len(remove), 400):
            batch = db.batch()
            for it in remove[i:i + 400]:
                batch.delete(it["_ref"])
            batch.commit()
        print(f"Deleted {len(remove)} news items.")


if __name__ == "__main__":
    main()
