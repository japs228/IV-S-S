import json, glob, os, re, sys, urllib.request, email.utils, datetime, xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
UA = "Mozilla/5.0 (compatible; ivss-source-check/1.0)"
now = datetime.datetime.now(datetime.timezone.utc)
srcs = []
for f in sorted(glob.glob("data/news-sources/*.json")):
    r = os.path.basename(f)[:-5]
    for s in json.load(open(f)):
        if not (s["name"].startswith("Local news outlets") or "report" in s["name"] or "CAIR" in s["name"]): continue
        srcs.append({"set": "current", "region": r, "kind": s["kind"], "name": s["name"], "url": s["url"]})
for s in json.load(open("ops/tmp/candidates.json")): srcs.append(dict(s, set="candidate"))
seen = {}
uniq = []
for s in srcs:
    if s["url"] in seen: seen[s["url"]]["regions"].append(s["region"]); continue
    s["regions"] = [s["region"]]; seen[s["url"]] = s; uniq.append(s)
def pdate(t):
    t = (t or "").strip()
    if not t: return None
    try: return email.utils.parsedate_to_datetime(t)
    except Exception: pass
    try: return datetime.datetime.fromisoformat(t.replace("Z", "+00:00"))
    except Exception: return None
def check(s):
    res = {"status": None, "items": None, "newest_days": None, "note": ""}
    try:
        req = urllib.request.Request(s["url"], headers={"User-Agent": UA, "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=25) as r:
            res["status"] = r.status; body = r.read(3_000_000); ct = r.headers.get("content-type", "")
        txt = body.decode("utf-8", "replace")
        if "json" in ct or txt.lstrip().startswith("{"):
            j = json.loads(txt); feats = j.get("features", [])
            res["items"] = len(feats)
            ds = [pdate(f["properties"].get("sent")) for f in feats]
        elif txt.lstrip().startswith("<?xml") or "<rss" in txt[:500] or "<feed" in txt[:500]:
            root = ET.fromstring(body)
            items = root.findall(".//item") or root.findall(".//{http://www.w3.org/2005/Atom}entry")
            res["items"] = len(items); ds = []
            for it in items:
                for tag in ("pubDate", "{http://www.w3.org/2005/Atom}updated", "{http://www.w3.org/2005/Atom}published", "{http://purl.org/dc/elements/1.1/}date"):
                    e = it.find(tag)
                    if e is not None and e.text: ds.append(pdate(e.text)); break
        else:
            m = re.search(r"<title[^>]*>(.*?)</title>", txt, re.S | re.I)
            res["note"] = "html: " + (m.group(1).strip()[:80] if m else "")
            ds = []
        ds = [d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc) for d in ds if d]
        if ds: res["newest_days"] = round((now - max(ds)).total_seconds() / 86400, 1)
    except urllib.error.HTTPError as e: res["status"] = e.code; res["note"] = "http error"
    except Exception as e: res["note"] = type(e).__name__ + ": " + str(e)[:120]
    return dict(s, **res)
with ThreadPoolExecutor(3) as ex: out = list(ex.map(check, uniq))
json.dump(out, open("source-report.json", "w"), indent=1)
print("REPORT_START"); print(json.dumps(out)); print("REPORT_END")
