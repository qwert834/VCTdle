# VCTdle

[Play VCTdle](https://vctdle.org/) · [Contact the team](mailto:VCTdle2007@gmail.com)

VCTdle is a daily VALORANT Champions Tour guessing game. Watch a play and figure out which pro made it. You can play without an account on desktop or mobile.

## How to play

An agent wheel introduces an unplayed puzzle. Tap or click to skip the animation. You start with the **agent, map and event**. Search by player or team, then submit a guess.

| After | What unlocks |
| --- | --- |
| One wrong guess or skip | The first frame with identifying details covered |
| Two wrong guesses or skips | The muted clip |
| Six wrong guesses or skips | Optional sound and the **/ff?** surrender vote |

Guesses are unlimited. Skips count toward your total. Confirming a surrender ends the game as a loss. Solving on the first try earns **One Tap**. After the game, the player card shows the answer, event stats, difficulty and a countdown to midnight. Close it to watch the play with names visible, or use **Share Result** to copy your guess grid.

Each guess compares **team, country, region and career winnings**. Green means correct, yellow means a partial match and red means incorrect. For winnings, yellow means the difference is at most 25% of the larger amount. The arrow points toward the answer's earnings.

Players qualify through Tier 1 appearances or a place on a 2027 partner roster. Team comparisons include VCT international leagues, LOCK//IN, international Masters and Champions, including international events before 2023. Active players and substitutes count for their partner team and region immediately. Inactive players and staff keep only their qualifying history. Pacific and China require a Tier 1 team in that region or a partner roster spot there.

Search accepts names, aliases, full team names and VLR tags. A former team can bring up a player, and the dropdown always shows the latest team in the roster data. Run `python update_players.py` to rebuild event history and refresh the [32 partner teams](https://valorantesports.com/en-US/valorantesports/partner-teams) from VLR. The deployed site uses the resulting `players.js` snapshot.

Puzzles unlock at **midnight Eastern time** (`America/New_York`). Only games finished on their release date count toward Daily Stats and streaks. The calendar opens the archive. Puzzle links such as [#1](https://vctdle.org/#1) open a released play directly. If a date has no puzzle, the home page offers the latest release.

## Run locally

From the repository root, start the Python preview server.

```sh
python play.py
```

On Windows, `py play.py` also works. Add `--no-browser` to start the server without opening a tab. Visit [127.0.0.1:8765](http://127.0.0.1:8765/) and use a private window for a fresh game.

The preview serves the checkout and streams clips and difficulty totals from [vctdle.org](https://vctdle.org/). Playback requires internet access. You do not need Cloudflare credentials or local video files. The preview discards start and result submissions so testing leaves production counts unchanged.

## Planning future puzzles

The team uses a private spreadsheet to choose upcoming plays. The workbook contains answers, so keep it and its sharing link out of the repository. The game reads its release schedule from [puzzles.js](puzzles.js). Editing the spreadsheet alone does not publish a puzzle.

### Choose a clip

1. In the **Clips** worksheet, filter **Status** to **Ready**. **In puzzles.js** marks clips already in the schedule. Leave out rows marked **Skip**.
2. Use **Watch** to review the blurred clip. Compare the player, team and opponent with recent puzzles when choosing the next play.
3. Fill in the yellow **Our prediction** cell with a VALORANT rank from Iron (easiest) to Radiant (hardest). Once you add the play to `puzzles.js`, record the matching day in **Release date**.

### Import difficulty predictions

Download a fresh copy of the team's current workbook outside the repository. Pass its path explicitly to the [prediction importer](tools/predictions.py). The importer matches **File** to `clip.file` without the leading `clips/`. Keep any batch folder in the filename.

```sh
python -m pip install openpyxl
python tools/predictions.py "path/to/current-workbook.xlsx"
git diff -- puzzles.js
```

The importer updates only `prediction`. Review the diff before committing because blank cells clear existing predictions. Invalid ranks stop the import. Rerun it after scheduling any unmatched clips.

### Schedule and publish a play

1. Verify the match, map, round, agent, player POV, team and event stats against the broadcast and [VLR.gg](https://www.vlr.gg/). Check that the player is eligible in [players.js](players.js). Check for repeats using the VLR match ID, map, round and player ID.
2. Review the entire masked MP4 for visible names in the HUD, kill feed and replays. Save a masked first frame in [stills/](stills/). Prepare a matching unblurred version with the same timing for the reveal.
3. Upload the videos to the private **vctdle-clips** R2 bucket. Choose new object keys following the pattern `batch N/clip-NNN.mp4` and `batch N/clip-NNN-unblurred.mp4`. The Worker adds the `clips/` URL prefix. Uploading footage and deploying the schedule are separate steps.
4. Copy an entry in [puzzles.js](puzzles.js). Assign a permanent unique `id` and unused Eastern `date` in `YYYY-MM-DD` format. Archive numbers follow release order, independently of puzzle IDs and clip filenames. Keep published IDs and dates stable so existing saves still match.
5. Fill in the match and player details, summary, stats and still path. Set `clip.file` and `clip.reveal` to the actual paths with the `clips/` prefix. Times are seconds from the start of the MP4. Use `censored: true` only when the video itself covers all identifying details. The comments in [puzzles.js](puzzles.js) document additional masks and timing fields.
6. Check the agent, map and event keys in [intel.js](intel.js). Import predictions, review the diff and run the checks below. Push the schedule and stills to `main` ahead of release.

## Results and difficulty

Progress, streaks and theme preferences live in the browser. The Worker uses a random browser ID to count each puzzle once per browser. Different devices can count separately.

| Endpoint | What it records or returns |
| --- | --- |
| `POST /api/start` | Records a start on the first guess or skip if the game is still in progress. A first-try solve counts through its result. |
| `POST /api/result` | Records the first completed result, including the turn count, outcome and distinct pros guessed. |
| `GET /api/difficulty/<puzzle-id>` | Returns aggregate results and the number of finished games that guessed each pro. |
| `GET /api/career` | Returns release-day puzzle means and counts by career score. These aggregates are cached for 15 minutes. |
| `GET /api/career?placements=1` | With the browser's existing random ID in `X-VCTdle-Player`, also returns that browser's one-time archive credits. Personalized responses are private and uncached. |
| `POST /api/career/reset` | Records one permanent rank reset for a browser with a finished puzzle. Requires the same origin and the existing player ID header. |

The group icon below a guessed player shows that pro's count for the puzzle. Unfinished games are excluded. Your own finished game can be included.

**Our predicted difficulty** shows the team's prediction. Under it, the card says "BANG!!!" when the live rank matches and "lol" when it's two or more ranks off. After 20 finishes, the live rank uses solve rate and average turns on wins. The card refreshes every 10 seconds while visible and shows the number of finishes from 100 onward.

## Cloudflare deployment

Pushes to `main` trigger **Workers Builds: vctdle**. [Wrangler](wrangler.jsonc) runs [build.mjs](build.mjs), which copies public assets to `dist/` and generates `schedule.mjs` for [site.mjs](site.mjs). Keep the full schedule out of the static assets. [worker.js](worker.js) filters the schedule for `/puzzles.js` using Eastern time with a one-minute allowance for clock differences. The browser applies the release date again.

- **Production** runs at [vctdle.org](https://vctdle.org/). [move.js](move.js) brings saved games over from `www.vctdle.org`. The old `workers.dev` address is disabled.
- **R2** binds `vctdle-clips` as `CLIPS`. The Worker supports byte-range requests for seeking. Masked videos are accessible by URL. The Worker serves an unblurred video only once its scheduled release date arrives and the puzzle references it. Keep direct public bucket access disabled.
- **D1** binds `vctdle-results` as `RESULTS`. [results.sql](results.sql) defines the `starts`, `results`, `picks`, `shares` and `arrivals` tables and includes a query for starts versus finishes. It also defines `totals`, the running totals the game reads. The free plan allows 5 million rows read a day, so don't add queries that scan a whole table for every player.
- **Cloudflare Web Analytics** tracks visits separately from gameplay. Keep the privacy notice in [index.html](index.html) current when data collection changes.

Career ranks unlock after five release-day finishes, including previous games. Lower scores are better. Each win scores the player's guesses, including skips, minus the puzzle's mean guesses among release-day winners. Giving up scores the same difference with a minimum of +5. If nobody has solved the puzzle yet, a defeat scores +5. The player's score is the mean of these points across all qualifying games. The nine tiers use the percentage of qualified browsers with a strictly higher score. Tied scores share a rank. The Worker uses the Eastern date when a result arrives, so delayed submissions can differ from browser history. The distribution uses row 2 of `saved_report`, separate from private analytics in row 1.

One-time archive exception: browsers with at least five distinct post-release puzzle finishes recorded by 2026-12-24 23:32:54 UTC receive rank credit for all their archive finishes through that second. If a puzzle has no recorded release-day winners, these credits use its archive winners' mean through the cutoff. Later archive plays never qualify or affect those means. Archive credits do not change daily play counts or streaks.

After one finish, a browser can reset its rank once at any time. This excludes its credited archive games and daily results finished before December 25, 2026 (Eastern time) from placements and ranking. History, streaks, and puzzle means stay intact. Before deploying this update to an existing D1 database, create the new table with `CREATE TABLE IF NOT EXISTS rank_resets (player TEXT PRIMARY KEY, used TEXT NOT NULL DEFAULT (datetime('now')));`. Fresh databases include it in `results.sql`.

## Private player analytics

The Worker renders `/analytics` from D1 on demand and reuses the numbers for a minute. It counts distinct browser IDs with recorded starts or finishes by Eastern calendar day. Retention measures the share of newly seen IDs active the following day and exactly seven days later. Weekly new players run Monday to Sunday. The **Shared** column counts browsers that pressed **Share Result** on a finished puzzle, once each, recorded since December 24, 2026. Links in shared results carry `?s`. **Shared links** counts the browsers that opened one, once each, and how many of those played for the first time afterwards. **Streaks** follow the rule in [rules.js](rules.js): puzzles solved on their release date, on consecutive days, up to today or yesterday. If the `shares` or `arrivals` table is missing, its numbers stay empty and the rest of the report still works. Below the report, **Upcoming puzzles** shows every scheduled puzzle after today as its player card, with the answer, rank, stats, first frame and archive number. The cards come from the schedule in the Worker's code, and headshots of scheduled players are copied there from [players.js](players.js) at build time. No dashboard data is included in the static build.

In **Workers & Pages > vctdle > Settings > Variables and Secrets**, add a **Secret** named `ANALYTICS_PASSWORD`. Any nonblank password works within the 4 KiB encoded login form limit. We recommend using a password manager to generate at least 20 random characters. Share it privately with the other dashboard user. Never commit the value.

Open `https://vctdle.org/analytics` after deployment. Anyone with the shared password can see the report. Sign out on shared devices. The Worker checks a signed, secure HTTP-only cookie before querying D1. Sessions expire after four hours. Rotating the password invalidates all sessions. The separate `LOGIN_LIMIT` binding limits attempts to five per minute per IP per Cloudflare location. Missing settings disable the dashboard. The Python preview serves only the game.

## Development

| Area | Files |
| --- | --- |
| Home screen, board, dialogs and responsive layout | [index.html](index.html), [style.css](style.css), [theme.js](theme.js) |
| Game flow, guesses, archive and daily stats | [game.js](game.js), [rules.js](rules.js) |
| Agent wheel and Intel artwork | [wheel.js](wheel.js), [agent portraits](icons/agents.jpg), [intel.js](intel.js) |
| Video controls, masking and name reveal | [player.js](player.js), [player.css](player.css), [reveals/](reveals/) |
| Seasonal header and countdown | [holiday.css](holiday.css), [game.js](game.js), [holiday artwork](icons/holidays.png) |
| Roster and Tier 1 eligibility | [roster_events.json](roster_events.json), [update_players.py](update_players.py), [players.js](players.js) |

To refresh the roster, add the event to `roster_events.json` in chronological order, using the same event label as the schedule. Run `python update_players.py` with `curl` installed and review the generated changes. Keep the local `.vlr-cache` out of commits.

### Verify changes

Run the offline tests with Python 3 and Node.js 22.13 or newer.

```sh
python -B -m unittest discover -s tests
node --test
```

Check the home screen, clue progression, sound unlock, result card and archive on desktop and mobile. Verify that reloading restores progress and playing an archive puzzle leaves daily stats unchanged. Bump the relevant `?v=` in `index.html` when editing versioned assets. After deployment, check the live clip and its reveal on the release date.

## Credits and contact

VCTdle is a fan project by isotopichero and mylifeisamovie. Riot Games does not endorse or sponsor it. VALORANT artwork and game assets belong to Riot Games. Player data and event logos come from [VLR.gg](https://www.vlr.gg/). The game uses [Valorant-API](https://valorant-api.com/) for game artwork.

For bugs, business inquiries, clip credits or removal requests, email [VCTdle2007@gmail.com](mailto:VCTdle2007@gmail.com). For player card artwork, send a **920 × 1354 px** portrait with the subject **Artwork**, your preferred credit name and any social links.
