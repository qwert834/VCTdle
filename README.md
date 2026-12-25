# VCTdle

[Play VCTdle](https://vctdle.org/) · [Puzzle #1](https://vctdle.org/#1) · [Contact the team](mailto:VCTdle2007@gmail.com)

Guess which pro made a VALORANT Champions Tour play. Puzzles unlock at **midnight Eastern time** (`America/New_York`). On days without a new puzzle, the home page offers the latest release. Play on desktop or mobile without an account.

[How to play](#how-to-play) · [Career](#career) · [Local preview](#local-preview) · [Publish a puzzle](#publish-a-puzzle) · [Development](#development) · [Deployment](#deployment) · [Analytics](#analytics)

## How to play

Start with the agent, map and event. Tap the agent wheel to skip the animation. For regional leagues and stages, the event clue says **Regional**, shows all four league logos and hides the location. International events keep their own details.

Search by player name, alias, team name or VLR tag. For example, `kangkang` finds ZmjjKK and `EDG` finds current and former EDward Gaming players. Each suggestion shows the player's latest team in the roster.

| Wrong guesses or skips | What unlocks |
| --- | --- |
| 1 | The first frame with identifying details covered |
| 2 | The muted clip |
| 6 | Optional sound and the **/ff?** surrender vote |

Guesses are unlimited. Skips count as turns. A first-try solve earns **One Tap**. Confirming a surrender ends the puzzle as a defeat.

Each guess compares team, country, region and career prize money. Green means a match, yellow means a partial match and red means no match. A partial region match means the players share at least one region but have different region histories. For winnings, gold means the difference is at most 25% of the larger amount. The arrow shows whether the answer earned more ↑ or less ↓.

After a finish, the player card shows the answer, event stats, difficulty and time until the next puzzle. The count next to the team shows how many finished games included the correct player as a guess. Up to two other popular guesses appear beside the answer. Close the card to watch the reveal or use **Share Result** to copy up to ten recent turns and a puzzle link.

## Career

Open the **medal** in the header or on the player card, or select **View Career** after a game. The **calendar** opens the date-based archive. Both let you revisit released puzzles. Progress and streaks are saved in the current browser.

**Puzzle History** lists the newest release first. Select a row to play, resume or review it. The filter includes Unplayed, In Progress, Victory and Defeat. Unfinished rows show the agent and a placement icon. Finished rows show the player and predicted puzzle difficulty. **FF** marks a surrender, and **Archive** marks a finish outside the release day.

### Rank and scoring

Finish **five daily puzzles on their release days** to earn a rank. Wins and defeats count toward placement. Your **+/− vs. Average** starts with your first scored result. Lower is better.

| Result | Score | Example |
| --- | --- | --- |
| Victory | Your turns minus the average turns among release-day winners | 3 turns against a 5.5 average gives −2.5 |
| Defeat | The same difference, with a minimum of +5 | 7 turns against a 1-turn average gives +6 |
| Unfinished or missed | No score | No effect on the average |

A win waits for a recorded winner average. A defeat counts as +5 while the average is unavailable. Puzzle rows show negative scores in green and positive scores in red. Zero has no label.

Your Career score is the average of your qualifying scores. **Better than** is the percentage of ranked browsers with a strictly higher, worse score. Nine equal percentile bands run from Iron through Radiant. Tied scores share a rank. Standings refresh about every 15 minutes. The Worker uses the Eastern date when it receives a finish, so delayed submissions can differ from local history.

**Played**, **Streak** and **Best Streak** track release-day results. Solve on consecutive Eastern dates to build a streak. An archive win cannot repair a missed day.

### Archive credit and one-time reset

New archive plays do not affect rank. Browsers with at least five archive finishes recorded by **December 24, 2026 at 6:32:54 p.m. Eastern** received credit for all archive finishes through that moment. For puzzles without recorded release-day winners, those scores use the archive winners' average at the cutoff.

After one completed puzzle, **Reset Rank** is available once per browser ID. You can use it at any time. It removes only results finished **before December 25, 2026, Eastern time** from your rank, placement count and +/− average. It preserves later results, puzzle history, play counts and streaks. The confirmation shows how many daily placements you would still need. The reset is permanent.

## Local preview

From the repository root, run the Python 3 preview server.

```sh
python play.py
```

On Windows, `py play.py` also works. Use `--no-browser` to skip opening a tab. Visit [127.0.0.1:8765](http://127.0.0.1:8765/) or open a private window for a fresh save.

[play.py](play.py) serves the checkout, including the local schedule. Clips and public results come from [vctdle.org](https://vctdle.org/) and need internet access. No Cloudflare credentials or local MP4s are required.

The preview discards starts, finishes, shares and shared-link arrivals. Local shares omit the puzzle link. The Python server does not run the Worker or D1, so personalized ranks may be unavailable. Use the automated tests for rank resets and private analytics.

## Publish a puzzle

### Plan in the private spreadsheet

Keep the workbook and its sharing link outside the repository because they contain answers. The live schedule comes from [puzzles.js](puzzles.js).

1. On **Clips**, filter **Status** to **Ready**. Check **In puzzles.js** for existing entries and leave out rows marked **Skip**.
2. Use **Watch** to review the masked clip. Check for repeats by VLR match ID, map, round and player ID. Consider recent players, teams and opponents.
3. Enter a rank from Iron to Radiant in **Our prediction**. Record the matching **Release date** when you schedule the play.

### Prepare the files and schedule

1. Verify the match, map, round, agent, player POV, team and event stats against the broadcast and [VLR.gg](https://www.vlr.gg/). Check the player in [players.js](players.js).
2. Check the HUD, kill feed and replays for visible names. Save a masked first frame in [stills/](stills/). Prepare a matching unblurred MP4 with identical timing.
3. Upload both videos to the private `vctdle-clips` R2 bucket. Use unique keys such as `batch N/clip-NNN.mp4` and `batch N/clip-NNN-unblurred.mp4`.
4. Copy an entry in [puzzles.js](puzzles.js). Assign a permanent unique `id` and an unused Eastern `date` in `YYYY-MM-DD` format. Archive numbers follow release order. Published IDs and dates are part of browser save keys, so keep them stable.
5. Fill in the match details, player, summary, stats and still path. Prefix the R2 keys with `clips/` in `clip.file` and `clip.reveal`. Times are seconds from the start of the MP4. Set `censored: true` only if the file already masks every identifying detail. See the file header for mask and timing options.
6. Check agent, map and event names against [intel.js](intel.js). Keep the specific league in the schedule so the game can generate the regional clue.

### Import predictions and verify

Download a current workbook copy outside the repository. [tools/predictions.py](tools/predictions.py) matches **File** to `clip.file` without the leading `clips/`. Keep the batch folder in the filename.

```sh
python -m pip install openpyxl
python tools/predictions.py "path/to/current-workbook.xlsx"
git diff -- puzzles.js
```

**A blank prediction clears the existing prediction for a matched clip.** Invalid ranks stop the import. Rerun after scheduling any unmatched clips. Review the diff, run the [checks](#checks) and merge the schedule and stills into `main` before release. R2 uploads and schedule deployment are separate steps.

## Development

| Area | Files |
| --- | --- |
| Layout, dialogs and themes | [index.html](index.html), [style.css](style.css), [theme.js](theme.js) |
| Game flow, search, archive and Career | [game.js](game.js), [rules.js](rules.js) |
| Agent wheel and clues | [wheel.js](wheel.js), [agent portraits](icons/agents.jpg), [intel.js](intel.js) |
| Playback, masks and reveals | [player.js](player.js), [player.css](player.css), [reveals/](reveals/) |
| Puzzle difficulty | [difficulty.js](difficulty.js), [popularity.js](popularity.js) |
| Results, standings and dashboard | [worker.js](worker.js), [analytics.mjs](analytics.mjs), [analytics-view.mjs](analytics-view.mjs), [results.sql](results.sql) |
| Wingman in the corner and its bullet hell | [bullethell.js](bullethell.js), [style.css](style.css), [icons/](icons/) |

### Roster

The game uses a snapshot in [players.js](players.js). Search covers former teams. Team comparisons use qualifying Tier 1 history, including international leagues, LOCK//IN, Masters and Champions. International Masters and Champions before 2023 count too.

The [32 partner teams](https://valorantesports.com/en-US/valorantesports/partner-teams) for 2027 are listed in [roster_events.json](roster_events.json). Active players and substitutes count for their partner team and region immediately. Inactive players and staff retain only their qualifying history. Pacific and China require a Tier 1 team or a partner roster spot in that region.

To refresh, add events in chronological order using the schedule's event labels. Run `python update_players.py` with `curl` installed. Review the generated diff and keep `.vlr-cache` out of commits.

### Puzzle difficulty

The difficulty badge in Career uses the scheduled prediction or a popularity estimate when available. The player card switches to live difficulty after **20 finishes**, using solve rate and average turns on wins, including archive results. It refreshes every 10 seconds while visible and shows the number of finishes from 100 onward. These thresholds apply to puzzle difficulty only.

### Checks

Run the offline tests with Python 3 and Node.js 22.13 or newer.

```sh
python -B -m unittest discover -s tests
node --test
```

- Check clues, sound, surrender, the player card and the reveal on desktop and mobile.
- Verify that reloads restore progress and that **Archive → Today** opens today's puzzle. Check both Career shortcuts and the history filters.
- Confirm archive plays leave daily stats unchanged. Exercise the one-time reset with test data only.
- Bump the relevant `?v=` in [index.html](index.html) when changing versioned assets.

## Deployment

Pushes to `main` trigger the `vctdle` Cloudflare Workers build. [wrangler.jsonc](wrangler.jsonc) runs [build.mjs](build.mjs), which copies public assets to `dist/` and generates `schedule.mjs` for [site.mjs](site.mjs). Keep the full schedule out of static assets.

- **Schedule** — The Worker serves a filtered `/puzzles.js` with a one-minute allowance for clock differences. The browser checks the release date again.
- **R2** — `CLIPS` binds the private `vctdle-clips` bucket. The Worker supports byte ranges for seeking. Masked clips are accessible by URL. Reveals require a released puzzle that references the unblurred file. Check both versions on release day.
- **D1** — `RESULTS` binds `vctdle-results`. [results.sql](results.sql) defines the schema, including `rank_resets`. It also rebuilds `totals` from recorded results. The Worker caches the private dashboard in `saved_report` row 1 and Career standings in row 2.
- **Web Analytics** — Cloudflare tracks site visits separately from gameplay. Update the privacy notice in [index.html](index.html) when data collection changes.

### Gameplay API

A random browser ID lets the Worker count each browser once per puzzle. A player using multiple browsers can appear more than once.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/start` | Records the first guess or skip for an unfinished game. First-turn wins count through the result. |
| `POST /api/result` | Records the first finish, turn count, outcome and distinct pros guessed. |
| `GET /api/difficulty/<puzzle-id>` | Returns finish totals and counts of finished games that guessed each pro. |
| `GET /api/career` | Returns release-day winner averages and counts of ranked browsers by score. |
| `GET /api/career?placements=1` | With `X-VCTdle-Player`, also returns the browser's archive credits and reset status. The personalized response is private and uncached. |
| `POST /api/career/reset` | Records the one-time reset. Requires a finished puzzle, the same origin and `X-VCTdle-Player`. |
| `POST /api/share` | Counts a Share Result press once per browser per puzzle. |
| `POST /api/arrival` | Counts a visit through a shared `?s` link once per browser. |

## Analytics

The [private dashboard](https://vctdle.org/analytics) uses a one-minute report cache. It measures activity by browser ID and Eastern calendar day.

- **Activity and retention** count starts or finishes, first-time and returning players, and returns exactly one or seven days later. Weekly new-player totals run Monday through Sunday.
- **Streaks** count consecutive release-day wins through today or yesterday.
- **Shared links** tracks opens, first-time visitors and how many subsequently played. Share tracking began December 24, 2026.
- **Puzzle performance** shows the three newest releases by default. Expand the table for all released puzzles. Totals include archive plays, and turns include skips.
- **Upcoming puzzles** shows scheduled answers, difficulty predictions, stats, stills and puzzle numbers. Keep the dashboard private.

The Worker requires the `ANALYTICS_PASSWORD` secret and `LOGIN_LIMIT` binding. The password must be nonblank and fit the 4 KiB encoded form limit. Never commit it. Signed sessions last four hours. Rotating the password invalidates existing sessions.

## Credits and contact

VCTdle is a fan project by isotopichero and mylifeisamovie. Riot Games does not endorse or sponsor it. VALORANT artwork and game assets belong to Riot Games. Player data and event logos come from [VLR.gg](https://www.vlr.gg/). Game artwork uses [Valorant-API](https://valorant-api.com/).

Email [VCTdle2007@gmail.com](mailto:VCTdle2007@gmail.com) for bugs, business inquiries, clip credits or removal requests. For player card artwork, send a **920 × 1354 px** portrait with the subject **Artwork**, your preferred credit name and any social links.
