#!/usr/bin/env python3
"""Read incident report lists from the incident portal (read only).

Signs in with PORTAL_USERNAME / PORTAL_PASSWORD (environment variables,
set from GitHub Secrets), opens the Internal and External incident list
pages, and writes the rows to JSON files:

    python3 ops/portal_pull.py OUT_DIR

writes OUT_DIR/internal.json, external.json and rec.json, each
{"total": N, "rows": [[date, reportId, region, jamatkhana, types, status], ...]}.

Read-only by construction:
- It only signs in and opens list pages. It never clicks a report, a
  button, a form or a status control.
- Every request the browser makes is checked. Apart from the sign-in
  form and the list table's own data request, any request that is not a
  plain GET/HEAD is blocked before it leaves the browser.
- Only six columns are read: date, report ID, region, Jamatkhana,
  incident type and status. The Description column (and any other) is
  never read, so names, phone numbers and other personal details stay in
  the portal. Each kept value must also look exactly like what it should
  be (see clean_row); anything else is dropped or replaced with a fixed
  placeholder. The log shows counts only, never row content.
"""
import json
import os
import re
import sys

from playwright.sync_api import sync_playwright

BASE = os.environ.get("PORTAL_BASE", "https://incidentreport.xyz").rstrip("/")
# The lists' own date filter. The portal's history starts in April 2021;
# 2015 is simply "everything".
HISTORY_FROM = os.environ.get("PORTAL_FROM", "2015-01-01")
# Which columns are read from each list, in the order
# [date, report ID, region, Jamatkhana, type, status]. "" means "not
# read": the external list's Location and Address columns are free text
# that can hold personal details, so they are never read; the REC list
# has no Region column (apply_incidents.py finds it from the Jamatkhana).
LISTS = {
    "internal": ("/view_internal_incident_report",
                 ["Incident Date", "Report ID", "Region", "Jamatkhana", "Incident Type", "Current Status"]),
    "external": ("/view_external_incident_report",
                 ["Incident Date", "Report ID", "Region", "", "Incident Type", "Current Status"]),
    "rec": ("/view_rec_incident_report",
            ["Incident Date", "Report ID", "", "Jamatkhana", "Incident Type", "Current Status"]),
}
# Non-GET requests that are allowed: the sign-in itself, and the list
# table's data request (DataTables server-side paging, which reads only).
ALLOWED_WRITE_PATHS = ("/login.php", "/login", "/report_table_data.php")

EXTRACT_JS = r"""
async (WANT) => {
  for (let i = 0; i < 60 && !(window.jQuery && jQuery.fn.dataTable && jQuery.fn.dataTable.isDataTable('table')); i++)
    await new Promise(r => setTimeout(r, 500));
  if (!(window.jQuery && jQuery.fn.dataTable && jQuery.fn.dataTable.isDataTable('table'))) return {error: 'no table'};
  const dt = jQuery('table').DataTable();
  const heads = [...document.querySelectorAll('table thead th')].map(t => t.innerText.trim());
  // Only these columns are ever read. Description (free text with names,
  // phone numbers and other personal details) and any other column are
  // never touched, so they never leave the page.
  const idx = WANT.map(n => n ? heads.indexOf(n) : -1);
  if (idx[0] < 0 || idx[1] < 0) return {error: 'unexpected columns'};
  const drawn = () => new Promise(r => dt.one('draw', r));
  const grab = () => dt.rows().nodes().toArray().map(tr =>
    idx.map(i => (i >= 0 && tr.cells[i]) ? tr.cells[i].innerText.trim() : ''));
  let p = drawn(); dt.page.len(100).draw(); await p;
  let all = []; const pages = dt.page.info().pages;
  for (let i = 0; i < pages; i++) {
    if (i > 0) { p = drawn(); dt.page(i).draw('page'); await p; }
    all = all.concat(grab());
  }
  return {total: dt.page.info().recordsTotal, rows: all.filter(c => c[1])};
}
"""


REGIONS = {"central", "florida", "midwest", "northeast", "southeast", "southwest", "west"}
KNOWN_TYPES = {
    "bullying", "verbal altercation / abuse", "physical altercation / abuse", "break-in / theft",
    "suspicious person / suspicious vehicle / suspicious activity", "facility issue / property damage",
    "motor vehicle / parking lot incident", "medical incident / injury", "external visitor",
    "specialized incident", "animal / insect control", "fire / fire alarm / smoke detector triggered",
}
# Incident types are picked from a list in the portal; anything with
# digits, @ or unusual characters is replaced with "Other".
TYPE_RE = re.compile(r"^[A-Za-z][A-Za-z /&,'()-]{0,79}$")
MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]
DATE_RE = re.compile(r"^[A-Z][a-z]+ \d{1,2}, \d{4}")
ID_RE = re.compile(r"^[A-Z0-9]{3,10}$")
# A center name: letters, spaces and a little punctuation, no digits or
# @, so a phone number, email or other stray text can never pass as one.
CENTER_RE = re.compile(r"^[A-Za-z][A-Za-z .,'/()&-]{0,59}$")


def clean_row(r, kind):
    """Keep only fields that cannot carry personal information. Anything
    that does not look exactly like the expected value is dropped or
    replaced with a fixed placeholder, never copied."""
    date, rid, region, center, types, status = (r + [""] * 6)[:6]
    m = DATE_RE.match(date)
    if m:
        date = m.group(0)
    else:
        # The external and REC lists show dates as 2026-12-01 07:30 PM.
        q = re.match(r"^(\d{4})-(\d{2})-(\d{2})", date)
        if not q or not 1 <= int(q.group(2)) <= 12:
            return None
        date = f"{MONTHS[int(q.group(2)) - 1]} {q.group(3)}, {q.group(1)}"
    if not ID_RE.match(rid):
        return None
    if region.lower() not in REGIONS:
        if kind != "rec":
            return None
        region = ""
    if kind == "external":
        center = ""
    else:
        center = center if CENTER_RE.match(center) else "Unlisted center"
    tlist = []
    for t in types.split(","):
        t = re.sub(r"\s+", " ", t).strip()
        if t:
            tlist.append(t if (t.lower() in KNOWN_TYPES or TYPE_RE.match(t)) else "Other")
    status = status if status in ("Open", "Closed", "Pending", "In Progress") else "Other"
    return [date, rid, region, center, ", ".join(tlist), status]


def guard(route, request):
    path = request.url.split("?", 1)[0]
    if request.method in ("GET", "HEAD") or path.endswith(ALLOWED_WRITE_PATHS):
        route.continue_()
    else:
        print(f"blocked a {request.method} request", file=sys.stderr)
        route.abort()


def login_page_report(page, resp):
    """Log fixed facts about the sign-in page when its form is missing
    (status, path, title, counts). No page text is printed."""
    try:
        html = page.content().lower()
    except Exception:
        html = ""
    markers = [m for m in ("cloudflare", "captcha", "turnstile", "just a moment",
                           "access denied", "forbidden", "verify you are human") if m in html]
    print("sign-in page: HTTP", resp.status if resp else "none",
          "| path", page.url.split("?", 1)[0].replace(BASE, ""),
          "| title", repr(page.title()[:60]),
          "| inputs", page.locator("input").count(),
          "| frames", len(page.frames),
          "| markers", markers or "none", file=sys.stderr)


def main(out_dir):
    user = os.environ.get("PORTAL_USERNAME", "")
    pw = os.environ.get("PORTAL_PASSWORD", "")
    if not user or not pw:
        sys.exit("PORTAL_USERNAME and PORTAL_PASSWORD are not set (add them as repository secrets).")
    os.makedirs(out_dir, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.route("**/*", guard)
        resp = page.goto(BASE + "/login.php", wait_until="networkidle")
        if not page.locator("input[type=password]").count():
            login_page_report(page, resp)
            sys.exit("The portal's sign-in form did not appear (see the line above).")
        page.locator("input[type=password]").first.fill(pw)
        page.locator("input:not([type=password]):not([type=hidden]):not([type=checkbox])").first.fill(user)
        submit = page.locator("button:has-text('Sign In'), input[type=submit], button[type=submit], a:has-text('Sign In')")
        if submit.count():
            submit.first.click()
        else:
            page.locator("input[type=password]").first.press("Enter")
        try:
            page.wait_for_url(lambda u: "login" not in u.lower(), timeout=30000)
            page.wait_for_load_state("networkidle")
        except Exception:
            pass
        if "login" in page.url.lower():
            sys.exit("Sign-in failed: still on the login page. Check the PORTAL_USERNAME / PORTAL_PASSWORD secrets, "
                     "or the portal may be asking for a code or a human check.")
        for kind, (path, want) in LISTS.items():
            import datetime as _dt
            today = (_dt.date.today() + _dt.timedelta(days=1)).isoformat()
            page.goto(f"{BASE}{path}?start_date={HISTORY_FROM}&end_date={today}", wait_until="networkidle")
            if "login" in page.url.lower():
                sys.exit(f"Signed out while opening the {kind} list.")
            data = page.evaluate(EXTRACT_JS, want)
            if data.get("error"):
                if kind != "internal":
                    print(f"{kind}: {data['error']}; skipped", file=sys.stderr)
                    data = {"total": 0, "rows": []}
                else:
                    sys.exit(f"{kind}: {data['error']}")
            read = len(data["rows"])
            if data.get("total") and read != data["total"]:
                sys.exit(f"{kind}: read {read} rows but the portal reports {data['total']}.")
            rows = [c for c in (clean_row(r, kind) for r in data["rows"]) if c]
            with open(os.path.join(out_dir, kind + ".json"), "w") as f:
                json.dump({"total": len(rows), "rows": rows}, f)
            # Counts only: no row content is ever printed to the log.
            print(f"{kind}: {len(rows)} rows kept of {read} read")
        browser.close()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/portal")
