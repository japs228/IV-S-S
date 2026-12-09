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
- `data/news-sources/<region>.json`: the region's sources, all tested
  Dec 2026. `feed-local` entries are Google News searches per metro (faith
  incidents, and major safety events); `feed-agency` entries are FBI
  field-office news searches; `feed-weather` entries are NWS active alerts
  per state; `faith: true` marks faith-focused sources. If you can fetch a
  feed URL, read it; if not, run the same query with web search. X accounts
  can't be read automatically: treat them as hints only.
- `data/news-items/<region>.json`: what is already in the feed. Never edit or
  remove an existing item. Only append.

## Focus: faith first, plus major safety

The bulletin is read by non-technical executives who need the big-picture
safety and security view for each region. Faith-based security is the
priority:

1. **Faith-related items always come first.** These are incidents, threats,
   hate crimes, vandalism, arson, protests or security news involving a
   house of worship or a faith community (mosque, Jamatkhana, church,
   synagogue, temple, gurdwara; Muslim, Ismaili, Jewish, Christian, Hindu,
   Sikh and other communities), near a center or anywhere in the U.S. Mark
   each one `"faith": true`.
2. **Flag hate crimes and reports.** Mark `"hateCrime": true` on any item
   about a hate crime or bias incident (faith-based or not) near a center or
   of national significance. Mark `"report": true` on reports, studies,
   surveys and statistics about hate crimes or faith-based safety, such as
   FBI hate crime statistics, CAIR, ADL, academic or government studies. File
   these under `national` unless they are specific to the region. An item can
   carry several flags.
3. **Capture local news from each metro's own outlets.** The `Local news
   outlets` sources list the newspaper and TV stations per metro (e.g.
   Houston Chronicle, KHOU, KPRC, ABC13 for Houston). Keep notable local
   safety incidents within 20 miles of a center from these outlets, such as
   shootings, threats, unrest, arson and police activity that affects the
   area around a center.
4. **Other items are kept only when they are high impact for a center**:
   severe weather warnings that cover a center, evacuations or
   shelter-in-place orders, civil unrest or large protests near a center,
   mass-casualty incidents, bomb threats, terrorism alerts (DHS NTAS), and
   FBI or DHS notices relevant to faith-based or public venues.
5. **Drop routine crime that has no faith connection and no impact on a center**, such as ordinary
   robberies, traffic incidents and court sentencing, along with technical
   cyber advisories.

Write summaries in plain language for an executive: what happened, where,
and why it matters for the centers.

## What to look for (per region)

Look at roughly the last 3 days, plus upcoming events in the next 14 days.

| category | what | radius rule |
|---|---|---|
| `local` | Crime, police activity, threats, vandalism, shootings, protests turning violent, anything affecting a house of worship or the area around a center | must be near a center |
| `events` | Planned demonstrations, marches, large gatherings (e.g. mobilize.us listings) | must be near a center |
| `weather` | Two kinds. **Look-back:** significant weather events in the region over the past 30 days (major storms, flooding, wildfires, record heat or cold, prolonged power outages) and emerging patterns that call for proactive planning, such as repeat flooding in a metro, an early wildfire season, or a heat trend; say in the summary why it matters for the centers. **Upcoming:** NWS warnings and watches that cover a center. | look-back: region or metro level is enough; upcoming: must cover or be near a center |
| `agency` | Government safety and security advisories for faith-based organizations (DHS/CISA faith-based guidance, FEMA Nonprofit Security Grant news, DHS Center for Faith-Based Partnerships), active-shooter and targeted-violence advisories, DHS NTAS and FBI/DHS joint bulletins on heightened threats, alerts on rising hate crimes, and FBI field-office news for the region. **No technical cyber advisories.** | national or field-office level is enough; tag centers if the item names a place |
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
  "faith": true,
  "hateCrime": true,
  "addedAt": "2026-12-08"
}
```

- `id`: run `python3 ops/check_news.py`; it prints the **next free id**.
  Ids are global across all regions, so number every new item in sequence
  from there, across regions.
- `dateLabel`: the date of the event or publication as `Mon D, YYYY`
  (`Dec 8, 2026`). For an event, the event date.
- `sourceName`: the site's host name, as in the existing items.
- `faith`, `hateCrime`, `report`: `true` when the flag applies (see Focus);
  leave them out otherwise.
- `addedAt`: today's date (UTC), `YYYY-MM-DD`.
- Skip an item when its `sourceUrl` or the same title is already in that
  region's file.
- Keep each file as a JSON array, 2-space indented, newest items first
  (insert new items at the top).

## Upcoming events (data/events/upcoming.json)

Besides the news items, keep a list of **dated events in the next 10 weeks**
that matter for safety at the centers. Admins see it on the Analytics page
under "Upcoming events to plan for" and can add any event to the Current or
Next Month Bulletin of every region or of one region, where it becomes a card
in the row under Noteworthy U.S. incidents.

Look for, nationally and near each region's centers and metros:

- **Protests, rallies and marches** announced with a date (national days of
  action such as No Kings, local marches, campus or court-related rallies),
  especially ones near a center or touching faith communities.
- **Elections**: election days, runoffs and special elections in a state or
  city with centers.
- **Major religious holidays and festivals** with large gatherings (Ramadan,
  the Eids, Navratri, Diwali, Hanukkah, Passover, Christmas, Easter, Vaisakhi
  and similar), plus Ismaili community occasions with large jamatkhana
  attendance when the date is confirmed.
- **Large public gatherings**: parades, festivals, championship games,
  marathons and holiday celebrations that close roads near centers.
- **VIP visits and summits** that bring motorcades, closures or protests.
- **Anniversaries of attacks** on houses of worship or crowds, which can draw
  copycats or threats.

Format (one object per event, list sorted by `start`, 2-space indented):

```json
{
  "id": "2027-02-08-ramadan",
  "title": "Ramadan begins (expected)",
  "type": "religious",
  "start": "2027-02-08",
  "end": "2027-03-09",
  "regions": ["all"],
  "places": "Mosques and Muslim community centers nationwide",
  "placesByRegion": {"southwest": "Houston and Austin"},
  "note": "One or two plain-language sentences: what, where, when.",
  "why": "Why it matters for the centers. The first sentence goes on the bulletin card, so make it stand alone.",
  "priority": "high",
  "sourceName": "www.example.com",
  "sourceUrl": "https://www.example.com/story",
  "addedAt": "2026-12-09"
}
```

- `type`: `protest`, `election`, `religious`, `gathering`, `government`
  (VIP visit or summit) or `anniversary`.
- `regions`: `["all"]` for nationwide events, otherwise the region keys
  (`central`, `florida`, `midwest`, `northeast`, `southeast`, `southwest`,
  `west`) whose centers it affects. `placesByRegion` is optional: use it
  when a nationwide event has different local sites per region.
- `end` is optional (multi-day events). `priority` is `high` (shown as
  "Plan ahead") or `normal`.
- `sourceName` and `sourceUrl` may be empty only for fixed calendar dates
  (holidays); everything else needs a source.
- Add new events, correct dates when a source updates them, and remove
  events whose `end` (or `start`) date has passed. Never duplicate an `id`.
- Run `python3 ops/check_events.py` and fix every error before committing.

## Finish

1. Run `python3 ops/check_news.py` and `python3 ops/check_events.py` and fix
   every error they report.
2. If at least one item was added, set `areas.news` and `updatedAt` in
   `data/sync-status.json` to the current UTC time
   (`2026-12-08T13:05:00Z` style). Leave `areas.bulletins` and
   `areas.jkcenters` alone. This lights the app's Update button.
3. Commit only `data/news-items/`, `data/events/` and `data/sync-status.json`
   with the message `Daily news sync (Claude): N items, M events` and push to `main`. If the push is
   rejected, `git pull --rebase origin main`, re-run the checker (renumber if
   ids now clash), and push again.
4. If nothing new or changed was found, do not commit.
5. Do not touch any other file, branch, or pull request.
