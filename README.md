# IV S&S — IV Safety & Security

A shareable, view-only snapshot of the IV Safety & Security monthly regional
security bulletin, published so it can be opened from a link.

**Open the bulletin:** `index.html` in this repository (or via GitHub Pages
once enabled under Settings → Pages → Deploy from branch `main`).

## What's inside

- The Southwest October 2026 bulletin in the two-page bulletin format
  (61 reports; metro split Austin 29 / Greater Houston 32)
- Region views for all 7 regions: Central, Midwest, Northeast, Southeast,
  Southwest, West, Florida (regions other than Southwest show their
  blank-template state)
- Jamatkhana (JK) center lists: Central (11), Northeast (14),
  Southeast (11), Florida (5)
- News view: month filter, pending-review totals by category
  (National News, Regional/Local News, Weather Emergency, Agency Alerts),
  collapsible sections, and the source directory

## Data updates

The app keeps its working data in Firebase. Files under `data/` seed it.
News in `data/news-items/` is refreshed every morning by a scheduled Claude
task that commits straight to `main` (see `ops/daily-news-task.md`); the app
picks new items up when a region is opened or Update is pressed. The earlier
Muse "Space" sync has been retired.

The same task keeps `data/events/upcoming.json`: dated events in the next
10 weeks that matter for safety at the centers (rallies and protests,
elections, major religious holidays, large public gatherings, VIP visits and
anniversaries of attacks), nationwide or by region. Admins see them on the
Analytics page under "Upcoming events to plan for" and can add any event to
the Current or Next Month Bulletin of every region or one region, where it
appears as a card in the row under Noteworthy U.S. incidents.
`ops/check_events.py` validates the file.

Incident counts come from the regional incident portal. A GitHub Action
(`.github/workflows/incident-pull.yml`) runs every day at 5 AM Central (or by
hand) on an always-on computer set up as a self-hosted runner (see
`ops/incident-runner-setup.md`; the portal refuses GitHub's own servers), signs in with the `PORTAL_USERNAME` / `PORTAL_PASSWORD` repository
secrets, and reads the internal and external incident lists **read only**: it
never clicks, edits, submits or deletes anything on the portal. Only date,
report ID, region, center, type and status are read: no names, phone numbers,
descriptions or other personal details. The whole history (about 5 years) is
saved by region and month to the app's private Firestore database
(`incidents/{slot}_{YYYY-MM}`, plus `appmeta/incidentPull` for the last pull
time and whether it was automatic or manual) using the
`FIREBASE_SERVICE_ACCOUNT` secret. It is never committed to this public repo.
Every incident number on a bulletin comes from that history: the app
works out the center × category counts (Suspicious activity, Property,
Medical, Theft / vandalism, Assault, and Others for every other portal
type), the KPI cards, the charts and the
metro breakdown from the reports in the bulletin (critical reports on
their own, others once added on Analytics › Incident Reporting), the
trend watch from the portal's full internal totals for the reporting
month and the month before, the reporting period (a bulletin dated month
M reports month M-1, "to date" while that month is running), and the
most critical reports table (one row per critical report in the
bulletin, with its current portal status). The month's REC reports are listed in their
own block on page 1, outside the counts. Approved bulletins and months
before the Current Month Bulletin keep their numbers. Nothing is
committed to this repo by the pull. Portal center names are mapped in `ops/center-aliases.json`.

## Drafting At a glance and Patterns

In the editor, **Draft from incidents & news** under At a glance and under
Patterns this month writes a suggested version for the bulletin being
edited. It reads the bulletin's internal incident counts and critical
reports (compared with the month before), outside incidents (the portal's
external list in the incident history, plus news of attacks,
threats or hate crimes against faith communities), and the region's news
feed (local safety news near centers, rallies, weather, advisories) from
the 1st of the reported month to today. At a glance comes out as three
sentences: direct threats to our centers, what drove internal reports and
where, and the outside events with the priorities they point to. Each
suggested pattern shows where it came from (Internal, Outside incidents,
News) and can be ticked or left out. Nothing is saved until Save is
pressed, and the text can be edited freely after it is placed.

## Pushing from National

Admins and Super Admins see two tabs when National is picked in the
Region menu: **National bulletin** (the compiled view) and **Push to
regions**. On Push to regions they write an item once — **News**,
a **Trend or alert**, a **Recommended action** or an **Event** — and add
it with the usual add-to-bulletin picker to the Current or Next Month
Bulletin of any set of regions. News lands under Noteworthy U.S.
incidents, trends and alerts as an insight card on page 1, actions under
Recommended actions and events as an event card under Upcoming events,
each with a NATIONAL tag. Regions can still edit the copy in their
editor. Saving an edit to the item updates the copies in bulletins that
aren't approved; deleting it takes it out of them. Approved bulletins are
never changed. Items are stored on `regionmeta/national`, so no rules
change is needed.

`snapshot.html` is a static copy dated December 5, 2026 and does not update.

## Calendar (IV Workspace)

The app is now **IV Workspace**: the bulletin is one feature, the Calendar
another, each in its own section of the sidebar. The Calendar code is in
`calendar.js` and `calendar.css`.

- **National** plans a year in five steps (Themes, National events,
  Regional events, Required initiatives, Review), shares it with the
  regions, approves regions' suggested changes, and tracks which regions
  have done what. Items can go to all regions or chosen regions and
  centers. Month, Quarter and Year views; drag to move or resize.
- **Each region** sees National's items for it plus its own, adds its own
  themes and events (like camps), picks centers, marks things done,
  suggests changes to National items, and confirms the plan.
- **Access**: calendar access (None / View / Edit / National) sits next to
  bulletin access on Roles & Users. A *region lead* can give View or Edit
  calendar access to people in their own region. Admins are always
  National. Setup › Calendar holds the work streams and their colors.
- Data: `calitems`, `calregion`, `calrequests`, `calsettings` in
  Firestore. **Publish the updated `firestore.rules`** in the Firebase
  console, or the Calendar cannot load.
