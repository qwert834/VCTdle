# VCTdle

VCTdle is a daily VALORANT Champions Tour guessing game. Identify the pro from the agent, map and event, then from the first frame of the clip, then from the muted clip itself, and compare each guess against the mystery player. It runs in the browser with plain HTML, CSS and JavaScript. There are no accounts. Use the local server to play this review build.

## December 2026 review build

- **Guest history** includes a monthly calendar, streaks, personal best and average guesses. Open Stats to export a JSON backup before clearing browser data or changing devices. Preview an import before confirming it. Existing saves take priority.
- **Puzzle schedule** includes 26 puzzles, with 14 proposed daily entries for December 17 through 30. December 31 is the first open date. The daily videos are separate from the repository.
- **Video playback** supports retrying a failed clip or selecting a local file. Players can keep guessing if a video is unavailable.
- **Security** includes a restricted local server, a build that copies only approved runtime files, browser security headers and release checks for video requests. Anyone who can read the repository can see future answers and stills. Guest scores are editable on the player's device.

This snapshot is for local review. Before deploying, follow the [release checklist](LAUNCH.md) to verify the clips, Cloudflare routes and bucket privacy.

## Run the demo

1. Install [Git LFS](https://git-lfs.com/) and run `git lfs install`. Clone the repository and open its root directory. For an existing clone, run `git pull` followed by `git lfs pull`.
2. Check that [the havens8 compilation](https://www.youtube.com/watch?v=RIk9HWTy_9w) is beside `index.html` under the filename below. The full MP4 is 299,072,614 bytes. If you see a small text pointer instead, run `git lfs pull`. Keep the original edit because the timestamps depend on it.

   ```text
   Most Iconic Clips in VCT History - havens8 (1080p).mp4
   ```

3. Run `python play.py` with Python 3.9+ or `py play.py` on Windows. The server opens [the game](http://127.0.0.1:8765/) and supports seeking into the full recording using HTTP byte ranges. Use `--no-browser` to start quietly and Ctrl+C to stop.
4. Open [puzzle #2](http://127.0.0.1:8765/#2) for the Icebox demo. It plays seconds 388–401.15. You can also open `index.html` directly for a local smoke test.

## Cloudflare

Public Worker and preview URLs are disabled in [wrangler.jsonc](wrangler.jsonc). Check custom domains, routes, direct R2 access and older deployments separately. See [LAUNCH.md](LAUNCH.md) for preflight, rollout and rollback. No ads, sign-in or server-side guest history.

The Worker `vlaorandailygame` builds with `node build.mjs`. Only listed runtime assets and the scheduled stills are copied into `dist`. The build replaces this generated folder. Never publish the repository root. The Worker needs its private `CLIPS` binding to the `vctdle-clips` bucket for video playback.

Upload reviewed clips as `clip-NNN.mp4` at the bucket root. The Worker only serves exact scheduled paths from the first midnight worldwide (UTC+14) for each clip. The player follows local midnight. Once released, anyone with the URL can request the video. The schedule, answers and stills are public assets when the site is online. Never put confidential or embargoed material there.

Git LFS tracks the demo compilation. Other MP4, WebM and MOV files stay local by default. If a local video is missing, choose **Use local copy** or keep guessing from the other clues. Only local playback supports masks. A link to the original YouTube video, if supplied, is available after solving. No YouTube scripts load in the game. Clips marked `censored` need no masks. Git ignores `clips/`, so copy the files there to play them locally.

## What is playable

| Puzzle | Local release date | Source |
| --- | --- | --- |
| [#1](http://127.0.0.1:8765/#1) · Split | 2026-12-14 | Bring your own local copy to watch before solving |
| [#2](http://127.0.0.1:8765/#2) · Icebox | 2026-12-15 | Masked local compilation in Git LFS |
| #3 to #11 | 2026-12-05 to 2026-12-13 | `clips/clip-001.mp4` to `clip-009.mp4`, with the names covered in the video |
| [#12](http://127.0.0.1:8765/#12) · Summit | 2026-12-16 | `clips/clip-010.mp4`, with the names covered in the video |

The proposed Dec 17–30, 2026 queue adds 14 puzzles drawn from local backup material, with new dates. The original 12 entries keep their dates. Review the new queue against source footage and confirm R2 availability before launch. Each becomes available at local midnight. The homepage shows the latest released puzzle when a day has no new entry. It does not rotate old puzzles into new daily games. The archive and `#<id>` links only open released puzzles. The archive lists every day back to `FIRST_DAY` in `puzzles.js`, which is December 5, 2026, the first day with a puzzle. Days without a puzzle are greyed out.

- **Guesses are unlimited.** Start with the agent, map and event. A wrong guess or skip unlocks the masked **first frame**, then a second unlocks the muted **clip**. Use the tabs to revisit clues. After six misses or skips (`SOUND_AFTER` in `rules.js`), you can unmute. The masks stay on while guessing. Solving also unlocks optional audio and name reveal.
- Games previously closed as missed can be resumed. A later archive solve leaves the original daily outcome intact. Shares report the exact total and show up to the last ten turns.
- The board compares **team, country, region and main roles**. Green ✓ means the same, gold ≈ means some overlap, and red × means none.
- A player’s whole Tier 1 career counts, so a tile lists every team they have been on and every region they have played in. The player card shows the team, country and role from the time of the play, which come from the puzzle.
- A correct guess opens the player card with the pro’s headshot, their stats from the event, and share and archive buttons. **Player card** in the result panel reopens it. It also shows a [difficulty rank and a fun fact](#difficulty-and-fun-facts). A player without a fact shows **Coming soon**.
- The switch to the left of **Archive** changes between light and night mode. Each has its own colors and arena photo. The game starts in night mode and remembers the choice.
- Progress lives in `localStorage` under `guess-the-pro:daily:<date>:<id>`, after the game’s old name. The first daily guess or skip counts as a play. Only a solve on release day counts as a daily win. Older unfinished records do not distinguish daily from archive starts. Stats offers JSON backup, import preview and reset for released puzzles. Import skips existing records. Export temporary progress before navigating away if saving is unavailable. A missed day breaks a streak. For a fresh test, use a private browser window or clear just that puzzle’s key and reload.

## Where to make changes

| Files | Responsibility |
| --- | --- |
| [index.html](index.html), [style.css](style.css) | Page layout, dialogs, responsive styling and feedback legend. The colors of night and light mode are at the top of `style.css`. |
| [theme.js](theme.js), [icons/](icons) | The light and night switch in the top bar, which remembers the choice |
| [arena.jpg](arena.jpg), [crowd.jpg](crowd.jpg) | The backgrounds of night and light mode. `body::before` in `style.css` blurs and dims them. |
| [fonts/](fonts) | Anton and DINish, with their licenses |
| [rules.js](rules.js) | Turn progression, audio unlock, release selection, roster merging, comparisons and streaks |
| [saves.js](saves.js) | Validates local saves and handles guest backup and import |
| [game.js](game.js) | Search, turns, clues, archive, persistence, sharing and UI events |
| [player.js](player.js), [player.css](player.css) | Clip playback, masking, seek controls and post-game name reveal |
| [puzzles.js](puzzles.js) | Live puzzle schedule, answers and source timestamps |
| [intel.js](intel.js), [stills/](stills) | Agent and map art, event logos and places, and the first frame of each clip |
| [players.js](players.js) | Generated list of every player who can be guessed |
| [update_players.py](update_players.py), [roster_events.json](roster_events.json) | The script that builds that list, and the events it reads |
| [difficulty.js](difficulty.js) | The difficulty model, with every weight in `MODEL` at the top |
| [popularity.js](popularity.js), [facts.js](facts.js) | Public numbers for the difficulty model, and one fun fact per player |
| [update_popularity.py](update_popularity.py), [popularity_sources.json](popularity_sources.json), [update_facts.py](update_facts.py) | Scripts that refresh those two files, and the accounts and posts to look up |
| [prepare.html](prepare.html), [prepare.js](prepare.js), [prepare.css](prepare.css) | Local clip editor and scan heuristics |
| [clip-checks.js](clip-checks.js), [still.js](still.js) | Duplicate and mask checks shared with tests, plus masked first-frame export |
| [play.py](play.py) | Optional loopback server for development |
| [worker.js](worker.js), [wrangler.jsonc](wrangler.jsonc), [build.mjs](build.mjs) | The Cloudflare website: clips from R2 with seeking, the deployment settings, and the copy of the site files |
| [player-demo.html](player-demo.html) | Standalone YouTube embed experiment, separate from the game |

The browser loads classic scripts in the order at the bottom of `index.html`, except `theme.js`, which comes first so that the page never shows in the wrong mode. The data scripts populate `window.PLAYERS`, `window.PUZZLES`, `window.INTEL`, `window.POPULARITY` and `window.FACTS`. The game calls `VCTRules`, `VCTDifficulty` and `window.createPlayer` after those scripts load.

## Prepare the next daily puzzle

Two sets of unfinished work are checked in. Neither is loaded by the game.

- [clip-drafts.json](clip-drafts.json) holds 33 automatically suggested ranges from the havens8 compilation. Camera switches can split one play into several ranges. A range can also contain multiple plays.
- [part2.js](part2.js) holds six manually drafted candidates from the same compilation with answers and estimated masks. They still need visual review, source fields, permanent IDs, release dates, and an agent, map and first frame. The game doesn’t use their `clues`.

1. Open [the clip editor](http://127.0.0.1:8765/prepare.html), choose the original MP4, then **Load ranges** from `clip-drafts.json`. For a new compilation use **Scan video**. The scanner samples every half second to suggest cuts and kill-feed masks. A YouTube link alone supports timing drafts only.
2. Look for **Overlaps** in the clip list. **Exclude scheduled footage** subtracts used intervals and drops resulting fragments under one second. It leaves the source video untouched. Check both edges of the remaining ranges. For example, two of the original drafts contain portions of puzzle #2.
3. Under **Check the play**, enter the VLR match URL or ID, round on that map, player name or VLR player ID, map, agent and event. Follow the match and profile links. Verify the score, player POV, agent and decisive action against the broadcast. A valid roster ID alone cannot prove who made a play.
4. Trim, split or merge ranges. Watch the full masked cut. Check the scoreboard, kill feed, names, faces, replays and spectator switches. Use the jump buttons to inspect both sides of mask changes. Automatic checks catch invalid rectangles, time gaps with no masks, and full-clip blackouts. They cannot tell if a rectangle covers the right text. Edit moving tracks directly in puzzle data.
5. **Preview masked still** creates a JPEG from the first frame with masks baked in. Inspect it and save it in `stills/` using the suggested filename. Mark the clip reviewed and download the reviewed JSON. Changes to timing, masks or play details require another review. Use **Download all drafts** to save unfinished work.
6. Add the reviewed fields to a complete puzzle in `puzzles.js`. Give it a permanent unique `id`, unused local `date` in `YYYY-MM-DD` format, spoiler-free title, match-time team, region, country and role, summary and event stats. Add missing event art and location in `intel.js`, then [difficulty and fun facts](#difficulty-and-fun-facts).
7. Run the tests below. Preview with a past date locally and restore the intended release date before committing. Check playback after seeking and **Show names** after solving.

### How repeats are detected

The editor compares each candidate with all scheduled puzzles, including future dates, and the other approved clips in the open batch. It blocks overlapping ranges from the same filename or YouTube ID and the same **VLR match + map + round + player ID** across uploads. Different players in one round are allowed with distinct footage. Add approved batches to `puzzles.js` before starting another batch. Files sitting in Downloads are invisible to the editor.

The two examples use [Apeks vs. Natus Vincere](https://www.vlr.gg/459833/apeks-vs-natus-vincere-champions-tour-2025-emea-stage-1-w2/) on Split, round 5, and [FunPlus Phoenix vs. Team Heretics](https://www.vlr.gg/348462/funplus-phoenix-vs-team-heretics-champions-tour-2024-masters-shanghai-r3/) on Icebox, round 30. Count overtime by adding the scores before the play and adding one.

All times are in **seconds from the start of the original recording**. Coordinates are percentages of the full frame, measured from the top left.

| Field | Format |
| --- | --- |
| `matchId`, `round` | Numeric VLR match ID as a string, and the one-based round number on the map including overtime |
| `clip` | Source `file` and/or `youtube` video ID, `credit`, `start` and `end`. `censored: true` means every name is covered in the uploaded video itself, so it needs no additional masks. Set `localOnly: true` for a demo with no hosted clip. |
| `blurs` | Array of opaque rectangles `[left, top, width, height]`. Append `from, to` for a timed mask. |
| `hide` | Array of `[from, to]` intervals that black out the whole frame |
| `tags` | One track per moving name. Each track contains ordered `[time, left, top, width, height]` keyframes. The player interpolates between them. |
| `agent`, `map` | Names from `intel.js`, for the intel screen |
| `still` | Path of the first frame, with the names already covered |
| `stats` | Pairs of `[label, value]` for the player card. Four fit in a row. Without them the card leaves the stats out. |

## Player list

`players.js` has the 1,576 players who have played in VCT Tier 1, from 2021 to Valorant Champions 2026. It comes from the VLR.gg stats pages of 171 events. Each player has their teams, regions, country and main roles, plus a photo and earlier names if there are any. A role is a main one if it makes up at least a quarter of their maps. If a puzzle’s answer isn’t in the list, the game adds them.

[roster_events.json](roster_events.json) lists the events, oldest first. To add one, put it at the end with the label used in `puzzles.js`, its VLR.gg stats page as `url`, and a `region` unless it is international. Then run:

```sh
python update_players.py
```

The script uses Python’s standard library and `curl`. The first run reads every page, which takes about an hour, and can be stopped and started again. Pages of finished events are kept in `.vlr-cache`, so later runs only read what is new. Don’t commit that folder. Check the changes to `players.js` before committing them. `python update_players.py --help` describes the other event settings.

[history.js](history.js) is left over from an earlier, smaller list. The game no longer loads it.

## Difficulty and fun facts

Both work for any player with a VLR.gg profile. The number in the profile’s address is the player’s ID.

**Difficulty** uses VALORANT’s nine ranks, from **Iron** (easiest) to **Radiant** (hardest). The card shows all nine icons in a line, with the puzzle’s rank big. A famous clip of a famous player is easy. The model combines two scores:

- The clip: views, likes, comments, reposts, shares and saves on YouTube, Twitch, X and TikTok.
- The player: followers on those four and Instagram.

A clip with no numbers from any post counts as **Radiant** until you add one. Puzzle #2 is like this now. A clip with numbers also needs the player’s followers on Twitch, X or Instagram, or it says **Not rated yet**. List the biggest posts of the clip, such as the official ones. A small repost on its own makes the clip look unknown. In `popularity.js`, `null` means unknown and is estimated from the other numbers. `0` means zero. The weights are in `MODEL` in `difficulty.js`.

```sh
python update_popularity.py --discover 21328
python update_popularity.py
```

The first command adds the social accounts on a player’s VLR.gg page to `popularity_sources.json`. Add links to posts of the clip there by hand, under the puzzle ID. The second reads the numbers. YouTube, Twitch and X each need their own API key, set as an environment variable or in `popularity_keys.json`, which Git ignores. Never commit that file. A service without a key is skipped. TikTok and Instagram numbers are entered by hand in `popularity.js`, and a refresh keeps them. `python update_popularity.py --help` lists the keys and the limits each API sets on publishing its numbers. Read those before making the numbers public.

```sh
python update_facts.py
python update_facts.py 438 17976
python update_facts.py --show 438
```

**Fun facts** come from the player’s VLR.gg profile. The script finds everything it can say, scores each fact by how interesting and how rare it is, and keeps the best one. Without IDs it covers the players in `puzzles.js`. `--show` prints every candidate and saves nothing. A player with nothing interesting enough is left out. To use a fact from an interview, write it in `facts.js` with its source and the kind `interview`, and remove the player’s automatic one. The script never overwrites those.

## Verify changes

With the local clips available, run `node release-check.mjs 2026-12-17` to check this schedule. Replace the date to check a different 14-day window. This checks local files only and does not contact Cloudflare.

With Python and Node.js 20+ installed, run these offline tests from the repository root.

```sh
python -B -m unittest discover -s tests
node --test tests/*.test.js tests/*.test.mjs
node build.mjs
```

For a gameplay smoke test, open #2 in a fresh browser session and guess **paTiTek**. Check for partial team and role matches, the same region, a different country and the first frame. Skip once for the clip. Verify that turn seven offers optional sound, the masks remain and turn eight still accepts guesses. Reload, solve, check the share grid and open the archive. Playing an older day should leave daily stats unchanged. Switch themes and reload to check that the choice stays.

## Suggested next work

**Future goal for the still clue.** Show the moment of the first elimination in each clip. The editor currently captures the opening frame. When implementing this change, let the reviewer verify the elimination timestamp, preview the masks active at that moment and confirm the saved image hides player names. Keep the full clip’s playback start unchanged.

1. Review the six candidates in `part2.js`, then schedule one verified clip per day. Keep the VCT broadcast style.
2. Check the launch calendar and availability with `node release-check.mjs YYYY-MM-DD`.
3. Before bringing the website back, check that the clips play from R2. The current static client exposes answers and future puzzle data in source. If spoiler resistance matters, serve only released puzzles and validate guesses on a server.

Fan project. Unaffiliated with Riot Games. Player data comes from [VLR.gg](https://www.vlr.gg/). The two ability icons in `icons/`, the rank icons, agent art, map art and event logos belong to Riot Games. The event logos load from VLR.gg and the rest from [valorant-api.com](https://valorant-api.com/). Clip credits are stored with each puzzle.
