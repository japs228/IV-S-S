# Daily news task (Claude)

This is the job a scheduled Claude task runs every morning. It replaces the
old Muse "Daily news sync from Space". It finds new safety and security news
for each region, matches it to the Jamatkhana (JK) centers by distance,
appends it to `data/news-items/<region>.json`, and pushes straight to `main`.
The app loads those files when a region is opened or when someone presses
Update, so new items appear in the News Feed as **pending**. People still
triage every item before it goes into a bulletin.

## Inputs (read these first)

- `data/jkcenters/<region>.json`: the centers (`id`, `name`, `address`,
  `city`, `state`, `zip`, `metro`) for each of the 7 regions: central,
  florida, midwest, northeast, southeast, southwest, west.
- `data/news-sources/<region>.json`: the region's trusted sources (agency
  RSS feeds, FBI field offices, city/police/emergency-management X accounts,
  pages). Use them as search hints and preferred sources.
- `data/news-items/<region>.json`: what is already in the feed. Never edit or
  remove an existing item. Only append.

## What to look for (per region)

Look at roughly the last 3 days, plus upcoming events in the next 14 days.

| category | what | radius rule |
|---|---|---|
| `local` | Crime, police activity, threats, vandalism, shootings, protests turning violent, anything affecting a house of worship or the area around a center | must be near a center |
| `events` | Planned demonstrations, marches, large gatherings (e.g. mobilize.us listings) | must be near a center |
| `weather` | NWS warnings/watches and emergencies (winter storm, flood, hurricane, tornado, extreme heat/cold, red flag) | the alert area must cover or be near a center |
| `agency` | FBI field office releases for the region, DHS/NTAS bulletins, CISA alerts relevant to faith-based or public venues, state/local emergency management | field office or state level is enough; tag centers if the release names a place |
| `national` | U.S. news about faith communities, houses of worship, hate crimes, targeted violence, or security guidance | no radius; add to every region whose centers it plausibly affects (usually all) |

Skip cybersecurity-only advisories about industrial equipment, routine fraud
sentencing, sports, and anything dated before 2026. Aim for quality over
volume: about 5 to 15 new items per region per day is normal, 0 is fine.

## Radius matching

The distance rule comes from the News tab: an item is "local" when it is
within **20 miles of a center** (15 to 20 miles is the target). When the item
only gives a city or ZIP (no street or neighborhood), accept it when that
city or ZIP is within **50 miles** of a center.

- Estimate the distance in miles between the item's location and each center
  (use the center's city and ZIP; you know U.S. geography well enough to be
  within a few miles; when unsure, look the place up).
- Write every center that qualifies into `nearCenters`, closest first, as
  `{"id": <center id>, "name": "<center name>", "miles": <rounded number>}`.
- Drop `local`, `events` and `weather` items that match no center.
- `national` and `agency` items may have `"nearCenters": []`.

## Item format (exactly these fields)

```json
{
  "id": 478,
  "category": "local",
  "title": "Headline as published",
  "summary": "Two or three factual sentences: what happened, where, when, and anything a security lead would act on. No speculation.",
  "sourceName": "www.example.com",
  "sourceUrl": "https://www.example.com/story",
  "dateLabel": "Dec 8, 2026",
  "locality": "Sugar Land, TX",
  "status": "new",
  "usedMonthLabel": "",
  "nearCenters": [{"id": 12, "name": "Sugar Land", "miles": 2}],
  "addedAt": "2026-12-08"
}
```

- `id`: run `python3 ops/check_news.py`; it prints the **next free id**.
  Ids are global across all regions, so number every new item in sequence
  from there, across regions.
- `dateLabel`: the date of the event or publication as `Mon D, YYYY`
  (`Dec 8, 2026`). For an event, the event date.
- `sourceName`: the site's host name, as in the existing items.
- `addedAt`: today's date (UTC), `YYYY-MM-DD`.
- Skip an item when its `sourceUrl` or the same title is already in that
  region's file.
- Keep each file as a JSON array, 2-space indented, newest items first
  (insert new items at the top).

## Finish

1. Run `python3 ops/check_news.py` and fix every error it reports.
2. If at least one item was added, set `areas.news` and `updatedAt` in
   `data/sync-status.json` to the current UTC time
   (`2026-12-08T13:05:00Z` style). Leave `areas.bulletins` and
   `areas.jkcenters` alone. This lights the app's Update button.
3. Commit only `data/news-items/` and `data/sync-status.json` with the message
   `Daily news sync (Claude): N items` and push to `main`. If the push is
   rejected, `git pull --rebase origin main`, re-run the checker (renumber if
   ids now clash), and push again.
4. If nothing new was found, do not commit.
5. Do not touch any other file, branch, or pull request.
