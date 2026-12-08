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

`snapshot.html` is a static copy dated December 5, 2026 and does not update.
