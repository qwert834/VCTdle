# VCTdle

[Play VCTdle](https://vctdle.org/) · [Puzzle #1](https://vctdle.org/#1) · [Contact the team](mailto:VCTdle2007@gmail.com)

Guess which pro made a VALORANT Champions Tour play. Puzzles unlock at **midnight Eastern time** (`America/New_York`). On days without a new puzzle, the home page offers the latest release. Play on desktop or mobile. An account is optional.

[How to play](#how-to-play) · [Career](#career) · [Accounts](#accounts) · [Local preview](#local-preview) · [Publish a puzzle](#publish-a-puzzle) · [Development](#development) · [Deployment](#deployment) · [Analytics](#analytics)

## How to play

Start with the agent, map and event. Tap the agent wheel to skip the animation. When an event name has a region in it, the event clue says **Regional** instead, shows all four league logos and hides the location. International events keep their own details.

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

Open Career with the **rank button** above the guess box, which also shows the account name and opens the summary and account. The **medal** in the top bar and on the player card, and **View Career** after a game, go straight to Full career. **Archive**, under the guess box, opens the date-based archive. On phones, both are icons in the top bar. Both let you revisit released puzzles. Progress and streaks are saved in the current browser, and in your account if you sign in.

**Full career** opens the Career window, with the rank and stats above the list of puzzles, newest release first. Select a row to play, resume or review it. The filter includes Unplayed, In Progress, Victory and Defeat. Unfinished rows show the agent and a placement icon. Finished rows show the player and puzzle difficulty. **FF** marks a surrender, and **Archive** marks a finish outside the release day.

### Rank and scoring

Finish **five puzzles in any mix of daily and archive games** to earn a rank. Wins and defeats count toward placement. Your **+/− vs. Average** starts with your first scored result. Lower is better.

| Result | Score | Example |
| --- | --- | --- |
| Victory | Your turns minus the average turns among daily and archive winners | 3 turns against a 5.5 average gives −2.5 |
| Defeat | The same difference, with a minimum of +5 | 7 turns against a 1-turn average gives +6 |
| Unfinished or missed | No score | No effect on the average |

A win waits for a recorded winner average. A defeat counts as +5 while the average is unavailable.

Your displayed **+/−** is the average of your puzzle scores. For rank, subtract **0.75 × completed puzzles ÷ released puzzles** from that average. Daily and archive wins and defeats all count. Finishing 10 of 15 puzzles earns a 0.50 bonus, so a displayed −1.20 ranks as −1.70. Each new release increases the denominator.

**Top X%** is 100 minus the percentage of ranked browsers with a strictly higher, worse score, rounded up (to one decimal inside the top 1%). **Radiant** is the top 500 by score who also finished 70% of released puzzles and 5 on their release day (`RADIANT` in [rules.js](rules.js)). Everyone else is split by nine equal percentile bands from Iron up, and the top two bands are both Immortal. Radiant players see their exact placement beside their rank. Tied scores go to whoever finished more puzzles on release day, then to whoever reached the score first. Standings refresh about every 15 minutes. The Worker uses the Eastern date when it receives a finish, so delayed submissions can differ from local history.

**Played** counts daily and archive wins and defeats. **Daily Puzzles** counts only those finished on their release day, won or lost. **Daily Streak** tracks release-day wins. Solve on consecutive Eastern dates to build a streak. An archive win cannot repair a missed day.

Every completed puzzle counts toward rank, including games played before a previous rank reset.

### Bans

Whenever the standings refresh, the Worker looks for fast runs of unlikely first-guess solves (`SUSPECT` in [analytics.mjs](analytics.mjs)). Nobody it catches counts in anyone else's rank, place or Top X%, but they can keep playing, and their results stay in the puzzle totals.

The check needs at least five hard puzzles, most of them solved on the first guess, and at least five finishes with a time of their own. Games that an account saves together, such as ones finished offline, share one time and don't count toward how fast someone plays.

- Everyone it catches is **shadowbanned**. They still see the rank they would have, with a dot beside the Career title. This is worked out again each time, so they come back once their games stop looking suspicious.
- **At Radiant**, they are also listed in **Analytics → Suspicious players** (`ban_reviews`). The check never bans anyone by itself. **Not cheating** lets them back in at the next refresh and stops the check from catching them again. **Ban from Radiant** saves them in `bans` until we lift it. Only players who are Radiant in the latest standings, or would be without the check, can be banned. Someone who drops below it leaves the list and stays shadowbanned while they look suspicious. Either answer can be changed later under **Reviewed**.
- **A banned player** isn't on the leaderboard. Two days later their own Career stops at Immortal, and the game shows them the **Cheater detected** screen once by itself. After that, a **Ban appeal** button at the bottom left of the leaderboard opens it. They see the rank they would have, up to Immortal. Nothing tells them that they stopped counting: they get no dot, and `/api/career` doesn't list them.

**Appeal ban** opens a popup where they can write one message, up to 1,000 characters. It shows up in **Analytics → Ban appeals**, with their name and results. **Lift ban** lets them back into Radiant at the next refresh, and stops the check from catching them again. **Keep ban** changes their button to "Appeal denied". Either answer can be changed later under **Answered**.

When a banned browser joins an account that already has its own results, the ban doesn't follow, because the browser may be someone else's. The account is listed under **Suspicious players** instead. If the browser was cleared, the account is cleared too, even if it was banned. A new account that takes over the browser's ID keeps whatever applied to it.

Players added to `career_exclusions` by hand are shadowbanned until they are removed from it.

These need the tables in [results.sql](results.sql). See [Database setup before deployment](#database-setup-before-deployment).

## Accounts

Signing in with Discord or Google is optional. It keeps games, streaks and rank the same on every device, and lets Radiant players show a name, picture and banner on the **leaderboard**.

- **What we keep** is the ID Discord or Google gives us, the games, a random player ID, the date the account was made, the public name, and the agent and map picked as a picture and banner. We don't ask for an email address, and never save a Google name, a picture or a token.
- **Accounts made with Discord** start with the Discord username as their public name, cut to 20 characters. If it's offensive, the account starts without a name. It's copied once, so later changes on Discord don't matter, and connecting Discord to an existing account doesn't rename it.
- **Public names** are 1 to 20 letters, numbers, dots, dashes or underscores, with spaces in between. They don't have to be unique, and none are reserved.
- **First sign-in** takes over the browser's games, results and rank. If the account already has games, the player chooses whether to add this browser's or keep them separate until they sign out.
- **Two saves of one puzzle** keep the finished one, then the one finished on release day. If neither is finished, the one with more turns stays. Otherwise it's the account's. The same result counts for rank. If a browser that joins an account had finished the same puzzles, those results stay in the totals, but only the account is ranked (`left_out`).
- **Signing out** removes the account's games from the browser. **Sign out everywhere** ends the account's sign-ins on every device, including this one. It doesn't disconnect Discord or Google. **Deleting** the account removes everything above and keeps the anonymous results in the totals. Browsers that have its games keep them as a guest's, together with any that were kept separate, and a new account can take them over.
- **When a sign-in ends by itself**, the page says "You've been signed out", and new games are only saved in that browser. If the same account signs in again, they are saved to it.
- **Signing in to another account** after that sets the first account's games aside in that browser. Games started after the sign-in ended may be the new person's, so the game asks. If they aren't, they wait with the first account's. All of them come back, and any unsaved ones are saved, when the first account signs in there again. If that account was deleted, they become a guest's the next time someone signs in there, together with any that were kept separate from it.
- **Two tabs, two accounts**: every request says which account the page is for. If another tab has signed in to a different one, nothing is saved and the page reloads.
- **The leaderboard** lists every Radiant player, 500 at most, in Career order. The **total players** above it are everyone who ever started or finished a puzzle, the same as unique players in Analytics. Anonymous is off for new accounts. Until players save a name, after they clear it, or while Anonymous is on, the leaderboard hides their name, picture and banner. Scores refresh with Career. The list is kept for 30 seconds, so a new, changed or hidden name can take that long to show for everyone. One connection can open it 60 times a minute. Guests are listed as Anonymous.

Finished games that an account saves also become results, up to 10 a minute from one connection. The rest follow the next time it syncs. The Worker works out from the guesses whether an account's game was solved, and only takes results for an account from a browser signed in to it. This stops people from posting scores for someone else. It can't stop someone who looks up the answer first, because released answers are in `/puzzles.js` and anyone can play as a guest before signing in. Bans apply to the leaderboard too.

### Set up accounts

Accounts stay hidden until at least one provider has both its secrets, so the code can be deployed first.

1. Create the tables, if you haven't in [Database setup](#database-setup-before-deployment): `npx wrangler d1 execute vctdle-results --remote --file accounts.sql`
2. In the [Discord developer portal](https://discord.com/developers/applications), create an application. Under **OAuth2**, add the redirect `https://vctdle.org/api/auth/discord/callback`.
3. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), set up the consent screen and publish it, then create a **Web application** client with the redirect `https://vctdle.org/api/auth/google/callback`.
4. Save each value as a secret of the `vctdle` Worker: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, for example with `npx wrangler secret put DISCORD_CLIENT_ID`. Never commit them.
5. Sign in on two devices and check that a game shows up on both.

To turn accounts off, delete the secrets. Saved accounts stay in D1.

Offensive public names are refused when someone saves them. The word lists are in [names.mjs](names.mjs).

To take a player off the leaderboard for good, find their account in the D1 console first, because several can have the same name. `finished` is the number under Played on the leaderboard: `SELECT id, name, created, (SELECT COUNT(*) FROM results WHERE results.player = accounts.player) AS finished FROM accounts WHERE name = 'the name'`. Then run `UPDATE accounts SET board = -1, name = NULL WHERE id = 'the id'`. The next time the leaderboard is opened after 30 seconds, they are gone and everyone below moves up a place, in Career too. A browser that opened Career shortly before can show the old place for up to 15 minutes. They still see the rank they would have. It lasts if they delete the account and join a new one from a browser that has their old results. To undo it, run `UPDATE accounts SET board = 1 WHERE id = 'the id'`.

### Try accounts locally

Run `node build.mjs`, then `node tools/preview-accounts.mjs`, and open [localhost:18133](http://localhost:18133/). It runs the real Worker code with a pretend sign-in page and an empty database in memory. It never contacts Discord, Google or D1.

## Local preview

From the repository root, run the Python 3 preview server.

```sh
python play.py
```

On Windows, `py play.py` also works. Use `--no-browser` to skip opening a tab. Visit [127.0.0.1:8765](http://127.0.0.1:8765/) or open a private window for a fresh save.

[play.py](play.py) serves the checkout, using the initial dates in `puzzles.js`. It does not read the live D1 order. Clips and public results come from [vctdle.org](https://vctdle.org/) and need internet access. No Cloudflare credentials or local MP4s are required.

The preview discards starts, finishes, shares, shared-link arrivals and bullet hell plays. Local shares omit the puzzle link. The Python server does not run the Worker or D1, so personalized ranks may be unavailable. Use the automated tests for Career scoring and private analytics.

## Publish a puzzle

### Blur a clip

The blur tool runs on your computer, without an AI or an internet connection after setup. You mark what to hide and it does the blurring.

1. Double-click [tools/blur/blur.bat](tools/blur/blur.bat) on Windows. The first start installs what it needs and takes a minute. On other systems, install `opencv-python-headless numpy imageio-ffmpeg` with pip and run `python tools/blur/blur.py`.
2. Name the clip, such as `clip-133`, choose a video that is already cut to length, and select **Open**.
3. Pick the broadcast layout and select **Add usual spots**. Remove the covers this clip doesn't need, and drag on the picture to add others. Set when each one starts and ends.
4. Select **Moving name**, pause where a name above a player is readable, and drag tightly around it. Do this once for each name.
5. Select **Blur the whole clip**, then check the result frame by frame around cuts, kills and cover changes. The tool can't tell if a name is still showing.

The blurred clip, the unblurred one and the first frame are saved in `Videos/VCTdle blur/clip-NNN/blurred`. The covers are saved too, so you can open the clip again and change them.

### Prepare the files and schedule

1. Verify the match, map, round, agent, player POV, team and event stats against the broadcast and [VLR.gg](https://www.vlr.gg/). Check the player in [players.js](players.js), and check [puzzles.js](puzzles.js) for the same play.
2. Check the HUD, kill feed and replays for visible names. Save a masked first frame in [stills/](stills/). Prepare a matching unblurred MP4 with identical timing.
3. Upload both videos to the private `vctdle-clips` R2 bucket. Use unique keys such as `batch N/clip-NNN.mp4` and `batch N/clip-NNN-unblurred.mp4`.
4. Copy an entry in [puzzles.js](puzzles.js). Assign a permanent unique `id` and an unused Eastern `date` in `YYYY-MM-DD` format. Archive numbers follow release order. Published IDs and dates are part of browser save keys, so keep them stable.
5. Fill in the match details, player, summary, stats, still path and a `prediction` from Iron to Radiant. Prefix the R2 keys with `clips/` in `clip.file` and `clip.reveal`. Times are seconds from the start of the MP4. Upload a pre-blurred file that covers every identifying detail and set `censored: true`. The player does not apply masks.
6. Check agent, map and event names against [intel.js](intel.js). Keep the specific league in the schedule so the game can generate the regional clue.

### Edit upcoming puzzles

Use **Analytics → Upcoming puzzles → Edit order & ranks**. Drag a handle or use the arrows to move a puzzle. To trade the dates of two puzzles, choose **Swap** on one and then on the other. Dates and puzzle numbers stay in place. Pick a predicted rank from Iron to Radiant. The prediction follows the play when you move it. You can change a rank without changing any dates. Review the order, then choose **Save changes** or **Discard changes**. Saving updates the schedule immediately without a deployment or spreadsheet edit.

**Schedule history** previews the order and ranks from the last ten saves and the original schedule. Save a preview to undo a change. Only puzzles that are still movable can change dates. If another editor saves, a date locks or the available slots change, reload before trying again.

The Worker locks tomorrow's puzzle at **11:59 PM Eastern**, when its data first becomes available. The game switches at midnight Eastern, including across daylight saving changes. Open tabs refresh automatically.

Keep adding new puzzle content in `puzzles.js` with a new ID and a free future date. Keep existing IDs and date slots intact. D1 stores date assignments, rank predictions, a shared analytics label and UTC time in `schedule_history`. An empty table starts with the deployed order. New IDs use their initial slots until reordered. The dashboard reads the latest order directly. Public requests reuse the released list within a Worker instance until the next release boundary.

To test editing, run `node build.mjs` and `node tools/preview-order.mjs`, then open [the local editor](http://127.0.0.1:18132/analytics#upcoming). The preview runs on loopback without authentication and stores changes in memory until it stops. Never expose this preview publicly.

### Verify and merge

Review the diff, run the [checks](#checks) and merge the schedule and stills into `main` before release. R2 uploads and schedule deployment are separate steps.

## Development

| Area | Files |
| --- | --- |
| Layout, dialogs and themes | [index.html](index.html), [style.css](style.css), [theme.js](theme.js) |
| Game flow, search, archive and Career | [game.js](game.js), [rules.js](rules.js) |
| Agent wheel and clues | [wheel.js](wheel.js), [agent portraits](icons/agents.jpg), [intel.js](intel.js) |
| Playback and reveals | [player.js](player.js), [player.css](player.css), [reveals/](reveals/) |
| Blur tool | [tools/blur/](tools/blur/), [mask.py](.claude/skills/vctdle-clip/mask.py) |
| Puzzle difficulty | [difficulty.js](difficulty.js) |
| Results, standings and dashboard | [worker.js](worker.js), [analytics.mjs](analytics.mjs), [analytics-view.mjs](analytics-view.mjs), [results.sql](results.sql) |
| Accounts and the leaderboard | [accounts.mjs](accounts.mjs), [account.js](account.js), [accounts.sql](accounts.sql) |
| Wingman in the corner and its bullet hell | [bullethell.js](bullethell.js), [style.css](style.css), [icons/](icons/) |

### Roster

The game uses a snapshot in [players.js](players.js). Search covers former teams. Team comparisons use qualifying Tier 1 history, including international leagues, LOCK//IN, Masters and Champions. International Masters and Champions before 2023 count too.

The [32 partner teams](https://valorantesports.com/en-US/valorantesports/partner-teams) for 2027 are listed in [roster_events.json](roster_events.json). Active players and substitutes count for their partner team and region immediately. Inactive players and staff retain only their qualifying history. Pacific and China require a Tier 1 team or a partner roster spot in that region.

To refresh, add events in chronological order using the schedule's event labels. Run `python update_players.py` with `curl` installed. Review the generated diff and keep `.vlr-cache` out of commits.

### Puzzle difficulty

Career and the player card use the scheduled prediction until **20 finishes**. Puzzles without a prediction stay unrated until then. Both then use live difficulty based on solve rate and average turns on wins, including archive results. Career checks completed rows as they come into view. The player card refreshes every 10 seconds while visible and shows the number of finishes from 100 onward. These thresholds apply to puzzle difficulty only.

### Checks

Run the offline tests with Python 3 and Node.js 22.13 or newer.

```sh
python -B -m unittest discover -s tests
node --test
```

- Check clues, sound, surrender, the player card and the reveal on desktop and mobile.
- Verify that reloads restore progress and that **Archive → Today** opens today's puzzle. Check both Career shortcuts and the history filters.
- Confirm archive wins and defeats count toward Played, rank and the score average while streaks stay unchanged.
- Add changes players will notice to the top of **Patch Notes** (`#patch-notes` in [index.html](index.html)), without giving away upcoming puzzles. Give the "Latest" entry its date when it goes live. For a big update, also change the popup that introduces it (`#whats-new`): its words and `data-patch`. Everyone sees it once on the start screen, new players too, when accounts are on.
- Bump the relevant `?v=` in [index.html](index.html) when changing versioned assets.

## Deployment

Pushes to `main` trigger the `vctdle` Cloudflare Workers build. [wrangler.jsonc](wrangler.jsonc) runs [build.mjs](build.mjs), which copies public assets to `dist/` and generates `schedule.mjs` for [site.mjs](site.mjs). It also makes the page at [/privacy](https://vctdle.org/privacy) from the Privacy Policy window in [index.html](index.html), so edit the policy only there. Keep the full schedule out of static assets.

- **Schedule** — The Worker serves a filtered `/puzzles.js` with a one-minute allowance for clock differences. Results follow the same allowance. The browser checks the release date again.
- **R2** — `CLIPS` binds the private `vctdle-clips` bucket. The Worker supports byte ranges for seeking. Both masked and unblurred clips are public by URL as soon as they are uploaded. Anyone who guesses a numbered URL can see a future answer before release.
- **D1** — `RESULTS` binds `vctdle-results`. [results.sql](results.sql) defines the schema. It also rebuilds `totals` from recorded results. The Worker caches the private dashboard in `saved_report` row 1 and Career standings in row 2.
- **Web Analytics** — Cloudflare tracks site visits separately from gameplay. Update the privacy notice in [index.html](index.html) when data collection changes.

### Database setup before deployment

Merging to `main` puts the new Worker live within minutes, so the database has to be ready **first**. Use the files from the branch you are about to merge, not from `main`, which may not have the new tables yet. Every file is safe to run again.

1. Check out the branch to be merged, and run the [checks](#checks).
2. Create or update the tables, in this order. Signing in to Cloudflare with `npx wrangler login` comes first if you haven't.

   ```sh
   npx wrangler d1 execute vctdle-results --remote --file results.sql
   npx wrangler d1 execute vctdle-results --remote --file schedule.sql
   npx wrangler d1 execute vctdle-results --remote --file accounts.sql
   ```

   Without the `bans` and `ban_appeals` tables in `results.sql`, Career, the leaderboard and account sync fail. Without `schedule.sql`, puzzles don't load. Without `accounts.sql`, signing in fails. Run it again even if the account tables are already there, because `left_out` is new.
3. Merge to `main` and wait for the Cloudflare build to finish.
4. Open the site, finish a puzzle, and check Career, the leaderboard and Analytics.
5. Add the sign-in secrets last ([Set up accounts](#set-up-accounts)). Accounts stay hidden until then.

To go back, roll back the Worker in the Cloudflare dashboard. Leave the tables: an older version ignores ones it doesn't know.

### Schedule setup before deployment

1. Apply [schedule.sql](schedule.sql) to the existing database **before deploying this Worker**. Run `npx wrangler d1 execute vctdle-results --remote --file schedule.sql`. It's part of the steps above. This creates an empty history table and leaves gameplay results alone. Missing or inconsistent schedule data returns a 503 on uncached schedule requests to prevent publishing the wrong answer.
2. Anyone signed in with the existing analytics password can reorder future puzzles. Share the password only with trusted editors. There is no separate editor login or MFA. Saves require a valid session and a same-origin request, and are rate-limited by IP. History cannot distinguish individual editors.
3. After deploying, verify the current puzzle, the next scheduled date and the editor in Analytics. Keep the D1 history when rolling back code. Deploying an older build without scheduled IDs can invalidate the saved order.

### Gameplay API

A random browser ID lets the Worker count each browser once per puzzle. A player using multiple browsers can appear more than once.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/start` | Records the first guess or skip for an unfinished game. First-turn wins count through the result. |
| `POST /api/result` | Records the first finish, turn count, outcome and distinct pros guessed. |
| `GET /api/difficulty/<puzzle-id>` | Returns finish totals and counts of finished games that guessed each pro. |
| `GET /api/career` | Returns combined daily and archive winner averages, the bonus per completed puzzle, counts of ranked browsers by adjusted score, the Radiant order, the number of released puzzles and shadowbanned browsers, with a code in place of each player ID. The codes change every time the standings refresh, so they can't be used to follow someone who turns on Anonymous. |
| `POST /api/ban` | Returns the ban ID of a browser that was banned at least two days ago and the state of its appeal, or null. |
| `POST /api/ban/appeal` | Saves the one message a banned browser can send. |
| `GET /api/leaderboard` | Returns the total number of players and every Radiant player, with rank, puzzles finished and, for those who show it, name. Someone signed in, or a guest who sends their browser ID in `X-VCTdle-Player`, also gets their own place. |
| `/api/auth/…` | Signs in with Discord or Google, and signs out here or everywhere. |
| `/api/account…` | Returns or changes the account, saves its games, says whether an account still exists, or deletes it. Answers 412 if the page is for a different account than the one signed in. |
| `POST /api/share` | Counts a Share Result press once per browser per puzzle. |
| `POST /api/arrival` | Counts a visit through a shared `?s` link once per browser. |
| `POST /api/bullet-hell` | Counts a browser that plays Wingman's bullet hell once per Eastern day. |
| `POST /api/career-visit` | Records a browser's first Career visit through each of the three buttons. |
| `POST /api/play-another` | Records whether a browser was offered Play Another Puzzle and whether it clicked. |

## Analytics

The [private dashboard](https://vctdle.org/analytics) uses a one-minute report cache. It measures activity by browser ID and Eastern calendar day.

- **Activity and retention** count starts or finishes, first-time and returning players, and returns exactly one or seven days later. Weekly new-player totals run Monday through Sunday.
- **Non-unique players** counts a browser once for every puzzle, on the day it first started or finished it.
- **Monthly players** compares each month's unique and non-unique players with the projections in `PROJECTIONS` in [analytics-view.mjs](analytics-view.mjs). These are fixed estimates. Update them by hand.
- **Streaks** count consecutive release-day wins through today or yesterday.
- **Daily games per player** groups unique browsers by the exact number of puzzles they started or finished on release day. Wins, losses and unfinished attempts count once per puzzle. Archive plays are excluded.
- **Where visits come from** lists the sites, apps and countries behind the last 7 days of visits, read from Cloudflare Web Analytics.
- **Shared links** tracks opens, first-time visitors and how many subsequently played. Share tracking began December 24, 2026.
- **Accounts made** counts new accounts today, in the last 7 days and since January 1, 2027, by Eastern day. Deleted accounts aren't counted.
- **Bullet hell players** counts browsers that pressed Play today, in the last 7 days and overall.
- **Ranked players** shows the current Career standings count and its percentage of all unique players since tracking began. Tied players count individually. Banned and shadowbanned players are excluded.
- **Puzzle performance** shows the three newest releases by default. Expand the table for all released puzzles. Totals include archive plays, and turns include skips.
- **Upcoming puzzles** shows scheduled answers, difficulty predictions, stats, stills and puzzle numbers. Keep the dashboard private.

The Worker requires the `ANALYTICS_PASSWORD` secret and `LOGIN_LIMIT` binding. The password must be nonblank and fit the 4 KiB encoded form limit. Never commit it. Signed sessions last four hours. Rotating the password invalidates existing sessions.

Visit sources also need the `CLOUDFLARE_ANALYTICS_TOKEN` secret, a Cloudflare API token with only the **Account Analytics: Read** permission. Without it, that section says so and the rest of the dashboard works.

## Credits and contact

VCTdle is a fan project by isotopichero and mylifeisamovie. Riot Games does not endorse or sponsor it. VALORANT artwork and game assets belong to Riot Games. Player data and event logos come from [VLR.gg](https://www.vlr.gg/). Game artwork uses [Valorant-API](https://valorant-api.com/).

Email [VCTdle2007@gmail.com](mailto:VCTdle2007@gmail.com) for bugs, business inquiries, clip credits or removal requests. For player card artwork, send a **920 × 1354 px** portrait with the subject **Artwork**, your preferred credit name and any social links.
