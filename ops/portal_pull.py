#!/usr/bin/env python3
"""Read incident report lists from the incident portal (read only).

Signs in with PORTAL_USERNAME / PORTAL_PASSWORD (environment variables,
set from GitHub Secrets), opens the Internal and External incident list
pages, and writes the rows to JSON files:

    python3 ops/portal_pull.py OUT_DIR

writes OUT_DIR/internal.json and OUT_DIR/external.json, each
{"total": N, "rows": [[date, reportId, region, jamatkhana, types, status], ...]}.

Read-only by construction:
- It only signs in and opens list pages. It never clicks a report, a
  button, a form or a status control.
- Every request the browser makes is checked. Apart from the sign-in
  form and the list table's own data request, any request that is not a
  plain GET/HEAD is blocked before it leaves the browser.
- The Description column is never read, so names and personal details
  stay in the portal.
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

BASE = os.environ.get("PORTAL_BASE", "https://incidentreport.xyz").rstrip("/")
# How far back the list goes, in the portal's 30-day blocks. 4 blocks
# (about 120 days) always covers this month and the two months before it.
BLOCKS = 4
LISTS = {
    "internal": "/view_internal_incident_report.php",
    "external": "/view_external_incident_report.php",
}
# Non-GET requests that are allowed: the sign-in itself, and the list
# table's data request (DataTables server-side paging, which reads only).
ALLOWED_WRITE_PATHS = ("/login.php", "/login", "/report_table_data.php")

EXTRACT_JS = r"""
async () => {
  if (typeof jQuery === 'undefined' || !jQuery.fn.dataTable) return {error: 'no table'};
  const dt = jQuery('table').DataTable();
  const heads = [...document.querySelectorAll('table thead th')].map(t => t.innerText.trim());
  const col = n => heads.indexOf(n);
  const drawn = () => new Promise(r => dt.one('draw', r));
  const grab = () => dt.rows().nodes().toArray().map(tr => [...tr.cells].map(td => td.innerText.trim()));
  let p = drawn(); dt.page.len(50).draw(); await p;
  let all = []; const pages = dt.page.info().pages;
  for (let i = 0; i < pages; i++) {
    if (i > 0) { p = drawn(); dt.page(i).draw('page'); await p; }
    all = all.concat(grab());
  }
  const pick = (c, n) => { const i = col(n); return i >= 0 ? c[i] : ''; };
  return {
    headers: heads.filter(h => h !== 'Description'),
    total: dt.page.info().recordsTotal,
    rows: all.filter(c => c.length > 1).map(c => [
      pick(c, 'Incident Date'), pick(c, 'Report ID'), pick(c, 'Region'),
      pick(c, 'Jamatkhana'), pick(c, 'Incident Type'), pick(c, 'Current Status')])
  };
}
"""


def guard(route, request):
    path = request.url.split("?", 1)[0]
    if request.method in ("GET", "HEAD") or path.endswith(ALLOWED_WRITE_PATHS):
        route.continue_()
    else:
        print(f"blocked {request.method} {path}", file=sys.stderr)
        route.abort()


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
        page.goto(BASE + "/login.php", wait_until="networkidle")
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
        for kind, path in LISTS.items():
            page.goto(f"{BASE}{path}?start=0&end={BLOCKS}", wait_until="networkidle")
            if "login" in page.url.lower():
                sys.exit(f"Signed out while opening the {kind} list.")
            data = page.evaluate(EXTRACT_JS)
            if data.get("error"):
                if kind == "external":
                    print(f"{kind}: {data['error']}; skipped", file=sys.stderr)
                    data = {"total": 0, "rows": []}
                else:
                    sys.exit(f"{kind}: {data['error']}")
            with open(os.path.join(out_dir, kind + ".json"), "w") as f:
                json.dump(data, f)
            print(f"{kind}: {len(data['rows'])} of {data.get('total')} rows")
            if data.get("total") and len(data["rows"]) != data["total"]:
                sys.exit(f"{kind}: read {len(data['rows'])} rows but the portal reports {data['total']}.")
        browser.close()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/portal")
