# News Items

One JSON file per region. The app loads these into the News Feed (as
pending items) when a region is opened or Update is pressed.

**Since Dec 8, 2026** new items are added every morning by a scheduled Claude
task that follows [`ops/daily-news-task.md`](../../ops/daily-news-task.md).
Those items carry `addedAt` and `nearCenters` (JK centers within the radius
rule, with approximate miles). `python3 ops/check_news.py` validates the files.

## Original export (Dec 6, 2026, from Muse)

Exported 2026-12-06 from the Muse Space "IV-Safety & Security" (News tab feed),
via the Space's `listnewsitems` action, one JSON file per region. Fields are
preserved exactly as the Space returns them: `id`, `category`
(national | local | weather | agency), `title`, `summary`, `sourceName`,
`sourceUrl`, `dateLabel`, `locality`, `status` (new | used | dismissed) and
`usedMonthLabel`.

Status wording: **pending** = status `new` (awaiting review in the News tab),
**used** = moved into a bulletin, **dismissed** = dismissed by the user.

| Region | Total | Pending (new) | Dismissed | Used |
|---|---|---|---|---|
| Central | 0 | 0 | 0 | 0 |
| Midwest | 0 | 0 | 0 | 0 |
| Northeast | 0 | 0 | 0 | 0 |
| Southeast | 51 | 51 | 0 | 0 |
| Southwest | 63 | 63 | 0 | 0 |
| West | 0 | 0 | 0 | 0 |
| Florida | 0 | 0 | 0 | 0 |
| **Total** | **114** | **114** | **0** | **0** |

Notes:
- The listing action returns the region's current feed; every item it returned
  at export time had status `new`. No used or dismissed items were returned
  for any region.
- Southwest's item ids run 1–66 with ids 31, 32 and 64 absent from the feed —
  those records are not returned by the Space's listing action (deleted, or
  used/dismissed and filtered out by the Space), so they are not in this
  export.
- The feed covers 2026-dated (or undated) items only, per the Space's rules.

## Cleanup

A weekly job (`.github/workflows/news-cleanup.yml`, `ops/news_cleanup.py`)
removes database copies of items more than 60 days old that were dismissed or
never added to a bulletin. It starts as a dry run. The app does not re-add
file items dated before that window, so removed items stay removed. This
folder itself is not changed.
