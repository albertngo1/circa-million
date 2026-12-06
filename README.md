# Circa Million standings & analysis

**Live:** https://albertngo1.github.io/circa-million/

Every [Circa Sports Million](https://www.circasports.com/circa-million) entry since 2020 (Million II–VIII), graded pick by pick against the contest lines.

Two views, kept apart:

**One season** (`#/VIII/follow`, `#/VII/standings`, …). Everything here is that season only, and switching seasons starts clean. Stars (★) are saved per season.

| Tab | What it shows |
|-----|---------------|
| **Who to follow** | The week's answer, e.g. "Follow the Top 10". The group is whichever one's 5 most-picked sides would have scored the most this season if copied every week. Below that: its **5 picks** with live status, the entries to follow with their picks, and how the group split vs the field. Then how much to trust it: a replay of copying the leader, top 10/25/100, the hottest 25, the whole field, or the least-picked sides, and whether early leaders kept winning. Field and team trends sit collapsed at the bottom. This is the default tab while a season is live. |
| **Standings** | Season or quarter (Q1–Q4) totals: points, W-L-P, hit %, a weekly heat strip, rank movement. **Players** groups entries that share a name (`SWAN BFLO-1/-2/-3`). |
| **Week** | The contest card with live scores and the field's split per side. Every entry's 5 picks, alive-for-5-0, and locked 5-0s. |

Click any entry to open its drawer: rank after each week, every pick with its crowd share, and tendencies vs the field.

**Season by season** (`#/seasons`) is the only view that compares seasons. It has one row per season (entries, winner, average entry, hit rate, 5-0 rate, underdog covers), entries per season, and players across seasons (best and average finish, top-1% finishes).

Unofficial fan tool, not affiliated with Circa Sports. Circa's PDFs are the official record.

## How it works

```
Circa WordPress media API ─► scripts/build-season.mjs ─► season-<N>.json ─► scripts/build-index.mjs ─► index.json
  selections + standings      pdftotext, parse, grade      card + packed picks    totals per player       alltime.json
  PDFs                        with ESPN final scores       (~250 KB gzipped)
                                                                     │
ESPN scoreboard (browser) ───────────────────────────────────────────┴─► site/ (static) re-grades unfinished weeks every 60s
```

- **Discovery:** `wp-json/wp/v2/media?search=Million-VIII` lists every contest PDF, so there's no page scraping.
- **Picks:** `Week-N-Selections.pdf`, one line per entry with 5 picks like `7. BEARS -3`. The parser handles every layout seen since 2020:
  - picks that wrap onto the next line;
  - a long name alone on a line, with its picks below;
  - a name glued to its first pick (`NAME-11. SEAHAWKS`, resolved against the week's card);
  - picks run together (`+2½28. JAGUARS`);
  - `-v2` / `_1` / `Week_2` file names;
  - quarter-leader subsets, which are skipped.
- **Missing picks:** Million VII week 2 has no usable picks file. Weeks like that take points and records from the difference between consecutive official standings.
- **Grading:** a pick covers when team score + line beats the opponent's score. Landing exactly on the line is a push (½ point). A canceled game (2022 BUF-CIN) is a push. A postponed game (2020 NE-DEN) is graded on its real result from the week it was played.
- **Renames:** Circa sometimes fixes an entry name mid-season (`GMABLINGGROCER-1` → `GAMBLINGGROCER-1`). Names within 2 edits that share the `-N` suffix and never pick in the same week are merged.
- **Verification:** each build compares season points with Circa's official standings. With `--verify-all`, it checks every week's standings file.

| Season | Entries | Match official standings |
|--------|--------:|--------------------------|
| VIII (2026, in progress) | 5,789 | 5,789 / 5,789, every week |
| VII (2025) | 5,684 | 5,683 / 5,684 |
| VI (2024) | 5,817 | 5,686 / 5,687 |
| V (2023) | 5,273 | 5,153 / 5,153 |
| IV (2022) | 4,684 | 3,018 / 3,018 |
| III (2021) | 4,090 | 4,028 / 4,033 |
| II (2020) | 3,153 | 2,471 / 2,475 |

The few misses are entries renamed to something unrelated mid-season, or one entry printed with 4 picks.

## Run locally

Needs Node 20+ and `pdftotext` (`brew install poppler` or `apt install poppler-utils`).

```bash
npm run build      # current season → _site/data, + archive/, index, page
npm run serve      # http://localhost:8765
```

Rebuild a finished season into `archive/` (it's committed, so CI never re-scrapes old seasons):

```bash
npm run archive -- VII
```

## Deploy

`.github/workflows/pages.yml` rebuilds the current season hourly while Circa posts: Saturday night for selections, Tuesday for standings. On other days it runs once. A scheduled run deploys only when Circa posted something new. A grading mismatch still deploys, then marks the run failed.

**New season:**
1. Run `npm run archive -- VIII`, then commit `archive/season-VIII.json`.
2. Set `CIRCA_SEASON: IX` in the workflow.
3. Re-enable the scheduled workflow in the Actions tab if GitHub disabled it after 60 days without commits.

## Gotchas

- **ESPN rejects CORS preflights (403).** Keep the browser score fetch a plain GET with no `cache:` option or custom headers. A query param busts caches instead.
- **ESPN returns 403 to `HeadlessChrome` user agents.** Pass a normal `--user-agent` when screenshot-testing.
- Use `Array.from()` before `.map()`-ing an `Int32Array` order into HTML. A typed array's `.map` coerces strings to 0.
