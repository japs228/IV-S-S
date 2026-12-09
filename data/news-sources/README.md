# News Sources by Region

One JSON file per region, used by the daily Claude news task
(`ops/daily-news-task.md`). The app's own Sources list is built from the same
list in `index.html` (`SEED_SOURCES`).

## Source review, Dec 9, 2026

Every source was tested from a GitHub server.

- **Retired:** the FBI field-office RSS feeds, which stopped updating in
  2022; the "FBI Press Releases (national)" page, which returns nothing; the
  incomplete NWS `point=` link; and CISA cybersecurity advisories, which are
  too technical for an executive audience.
- **Added:**
  - A faith-focused Google News search per metro (`faith: true`)
  - A major-safety-events search per metro
  - FBI field-office news searches
  - NWS active alerts per state
  - Two national faith-incident searches (houses of worship, and Muslim /
    Ismaili communities)
- **Kept:**
  - FBI national press releases
  - The Google News faith-incidents search
  - DHS NTAS, CISA houses-of-worship guidance and FB-ISAO, as reference
    pages
  - X accounts, as click-through links only. X blocks automated reading.

Fields: `id`, `name`, `url`, `kind` (`feed-local`, `feed-national`,
`feed-agency`, `feed-weather`, `page`, `x`), `groupLabel`, `note`, and
optionally `faith`.

## Additions, Dec 9, 2026

- **Agency, national:**
  - Government security advisories for faith-based organizations
  - Active-shooter and targeted-violence advisories
  - NTAS and heightened-threat bulletins
  - Rising hate crime alerts
- **Weather, per region:** a 30-day look-back on major weather events and
  trends, alongside the NWS alerts for what's coming.

All of these were tested and return current items.

## Original export (Dec 6, 2026, from Muse)


These files are the news sources from the IV-Safety & Security Space (exported 2026-12-06), used by the app's starting data. Each file is a JSON array of one region's source objects, with the fields exactly as stored in the Space (`id`, `name`, `url`, `kind`, `groupLabel`, `note`).

| File | Region | Sources |
| --- | --- | ---: |
| [central.json](central.json) | Central | 34 |
| [midwest.json](midwest.json) | Midwest | 15 |
| [northeast.json](northeast.json) | Northeast | 15 |
| [southeast.json](southeast.json) | Southeast | 30 |
| [southwest.json](southwest.json) | Southwest | 29 |
| [west.json](west.json) | West | 15 |
| [florida.json](florida.json) | Florida | 37 |
| **Total** | | **175** |
