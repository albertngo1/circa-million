# Circa Million sweat board

**Live:** https://albertngo1.github.io/circa-million/

Every [Circa Sports Million](https://www.circasports.com/circa-million) entry's 5 weekly picks, graded live against the contest lines. Use it to see who is winning a week, who is still alive for 5-0, how the season standings would look if the games ended now, and which side of each game the field is on.

Unofficial fan tool, not affiliated with Circa Sports. Circa's PDFs are the official record.

## How it works

```
Circa WordPress media API ──► scripts/build-data.mjs ──► _site/data/week-N.json ─┐
  (selections + standings PDFs,   (GitHub Action, on a       (picks, contest card,   │
   pdftotext -layout)              schedule)                  season points)         ├─► site/app.js (browser)
                                                                                     │   grades with site/grade.js
ESPN scoreboard API ─────────────────────────────────────────────────────────────────┘   every 60s while games are on
```

- **Discovery:** Circa uploads every contest PDF to WordPress, and `wp-json/wp/v2/media?search=Million-VIII` lists them all. No page scraping.
- **Picks:** `Week-N-Selections.pdf`. Each line is an entry name followed by 5 picks like `7. BEARS -3`. The number is the rotation number; rotation numbers pair into games as (1,2), (3,4), and so on.
- **Season points:** `Full-Season-Standings-After-Week-N.pdf`. The file name changes during the season (`Full-Season-1st-Quarter-Standings-…`, `Week-7-Standings-Update`), and the build matches all of them while skipping the last-place ("booby prize") files.
- **Grading:** a pick covers when team score + line beats the opponent's score. Landing exactly on the line is a push. A win scores 1 point and a push ½, matching Circa's scoring.
- **Live:** ESPN's scoreboard API answers with `Access-Control-Allow-Origin: *`, so the page fetches scores directly. There is no server.

`scripts/verify.mjs` re-grades every finished week and compares each entry's points to Circa's official standings. For weeks 1–12 of Million VIII, all 68,839 entry-weeks match.

## Run locally

Needs Node 20+ and `pdftotext` (`brew install poppler` or `apt install poppler-utils`).

```bash
npm run build                      # scrape → _site/data, copy site/ → _site
npm run verify                     # grading vs official standings
python3 -m http.server -d _site 8765
```

## Deploy

`.github/workflows/pages.yml` runs hourly while Circa posts (Saturday night for selections, Tuesday for standings) and once a day on other days. A scheduled run deploys only when the source PDFs changed. Pushes and manual runs always deploy.

## Gotchas

- **ESPN rejects CORS preflights (403).** Keep the score fetch a plain GET with no `cache:` option or custom headers. Use a query param to bust caches instead.
- **ESPN returns 403 to `HeadlessChrome` user agents.** Pass a normal `--user-agent` when screenshot-testing headless.
- **New season:** set `CIRCA_SEASON` (Roman numeral) and `NFL_YEAR` in the workflow env. The defaults are `VIII` / `2026`.
- GitHub disables scheduled workflows after 60 days without repo activity. Re-enable it in the Actions tab when a new season starts.
