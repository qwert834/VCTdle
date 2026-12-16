# VCTdle

VCTdle is a daily VALORANT Champions Tour guessing game. Identify the pro from the agent, map and event, then from the first frame of the clip, then from the muted clip itself, and compare each guess against the mystery player. The web app currently uses the title **Guess the Pro**. It runs in the browser with plain HTML, CSS and JavaScript. There is no build step, backend, account system or hosted deployment.

## Run the demo

1. Install [Git LFS](https://git-lfs.com/) and run `git lfs install`. Clone the repository and open its root directory. For an existing clone, run `git pull` followed by `git lfs pull`.
2. Check that [the havens8 compilation](https://www.youtube.com/watch?v=RIk9HWTy_9w) is beside `index.html` under the filename below. The full MP4 is 299,072,614 bytes. If you see a small text pointer instead, run `git lfs pull`. Keep the original edit because the timestamps depend on it.

   ```text
   Most Iconic Clips in VCT History - havens8 (1080p).mp4
   ```

3. Run `python play.py` with Python 3.9+ or `py play.py` on Windows. The server opens [the game](http://127.0.0.1:8765/) and supports seeking into the full recording using HTTP byte ranges. Use `--no-browser` to start quietly and Ctrl+C to stop.
4. Open [puzzle #2](http://127.0.0.1:8765/#2) for the Icebox demo. It plays seconds 388–401.15. You can also open `index.html` directly for a local smoke test.

Git LFS tracks the demo compilation. Other MP4, WebM and MOV files stay local by default. If a local video is missing, choose **Use local copy** or opt into the YouTube embed. **The embed can show names and spoil the answer.** Only the local video goes through the masking canvas. Even with masks, unmuting may reveal the player through commentary.

## What is playable

| Puzzle | Local release date | Source |
| --- | --- | --- |
| [#1](http://127.0.0.1:8765/#1) · Split | 2026-12-14 | Original YouTube example with optional local copy |
| [#2](http://127.0.0.1:8765/#2) · Icebox | 2026-12-15 | Masked local compilation with a YouTube fallback |

These are the only scheduled puzzles. Each becomes available at local midnight. The homepage shows the latest released puzzle when a day has no new entry. It does not rotate old puzzles into new daily games. The archive and `#<id>` links only open released puzzles. The archive lists every day back to `FIRST_DAY` in `puzzles.js`, which is August 23, 2026. Days without a puzzle are greyed out.

- You get seven guesses. The first is made from the **intel** screen: the agent, the map, and the event with its logo, place and coordinates. A wrong guess or skip unlocks the **first frame** of the clip, and the next one unlocks the **clip**. Sound unlocks for the last guess, because casters may say who it is. The buttons under the screen go back to earlier clues. The number of guesses is `GUESSES` in `rules.js`.
- The board compares **team, region, nationality, event and main roles**. A check means identical known values, ≈ means some overlap, and × means no overlap. Expand a tile with multiple values to see the full list.
- Teams, events and roles use recorded history. Region and nationality prefer the clip’s event and fall back to the latest roster entry. The player attached to a puzzle supplies the answer’s match-time details.
- A correct guess opens the player card with the pro’s headshot, their stats from the event, and share and archive buttons. **Player card** in the result panel reopens it. It also shows a [difficulty rating and a fun fact](#difficulty-and-fun-facts). A player without a fact shows **Coming soon**.
- Progress lives in `localStorage` under `guess-the-pro:daily:<date>:<id>`. Only games finished on their release date count toward daily stats. A missed day breaks a streak. For a fresh test, use a private browser window or clear just that puzzle’s key and reload.

## Where to make changes

| Files | Responsibility |
| --- | --- |
| [index.html](index.html), [style.css](style.css) | Page layout, dialogs, responsive styling and feedback legend. The colors of night and light mode are at the top of `style.css`. |
| [theme.js](theme.js), [icons/](icons) | The night and light switch in the top bar, which remembers the choice |
| [rules.js](rules.js) | Number of guesses, what each one unlocks, release selection, roster merging, comparisons and streak calculations |
| [game.js](game.js) | Search, turns, clues, archive, persistence, sharing and UI events |
| [player.js](player.js), [player.css](player.css) | Clip playback, masking, seek controls and post-game name reveal |
| [puzzles.js](puzzles.js) | Live puzzle schedule, answers and source timestamps |
| [intel.js](intel.js), [stills/](stills) | Agent and map art, event logos and places, and the first frame of each clip |
| [players.js](players.js), [history.js](history.js) | Generated roster snapshot and manually verified historical appearances |
| [difficulty.js](difficulty.js) | The difficulty model, with every weight in `MODEL` at the top |
| [popularity.js](popularity.js), [facts.js](facts.js) | Public numbers for the difficulty model, and one fun fact per player |
| [update_popularity.py](update_popularity.py), [popularity_sources.json](popularity_sources.json), [update_facts.py](update_facts.py) | Scripts that refresh those two files, and the accounts and posts to look up |
| [prepare.html](prepare.html), [prepare.js](prepare.js), [prepare.css](prepare.css) | Local clip editor and scan heuristics |
| [play.py](play.py) | Optional loopback server for development |
| [player-demo.html](player-demo.html) | Standalone YouTube embed experiment, separate from the game |

The browser loads classic scripts in the order at the bottom of `index.html`. The data scripts populate `window.PLAYERS`, `window.EXTRA_HISTORY`, `window.PUZZLES`, `window.INTEL`, `window.POPULARITY` and `window.FACTS`. The game calls `VCTRules`, `VCTDifficulty` and `window.createPlayer` after those scripts load.

## Prepare the next daily puzzle

Two sets of unfinished work are checked in. Neither is loaded by the game.

- [clip-drafts.json](clip-drafts.json) holds 33 automatically suggested ranges from the havens8 compilation. Camera switches can split one play into several ranges. A range can also contain multiple plays.
- [part2.js](part2.js) holds six manually drafted candidates from the same compilation with clues, answers and estimated masks. They still need visual review, source fields, permanent IDs and release dates.

1. Open [the clip editor](http://127.0.0.1:8765/prepare.html), choose the original MP4, then use **Load ranges** to open `clip-drafts.json`. Confirm replacement to resume without rescanning. For a different local compilation use **Scan video**. A YouTube URL alone supports manual timestamps only.
2. Trim, split or merge ranges. Check the scoreboard, kill feed, nameplates, face camera, replays and POV switches. Draw or remove masks and adjust their times. Preview the sequence at normal speed and seek across each cut.
3. Mark checked clips as reviewed and download the reviewed JSON. This exports timestamps and masks, leaving the original recording intact. **Download all drafts** saves unfinished work. The editor cannot import moving tag tracks. Edit those directly in the puzzle data.
4. Copy a complete object in `puzzles.js` and replace its clip and mask data with the reviewed values. Give it a unique permanent `id` and an unused local `date` in `YYYY-MM-DD` format. Changing either later changes the saved-game key.
5. Set a spoiler-free title, the exact event label, the player’s match-time details, ordered clues and a post-game summary. Include the VLR player ID if known, and the player’s `stats` from the event’s VLR stats page. Then add the difficulty and fun fact as described [below](#difficulty-and-fun-facts). For a `part2.js` candidate, copy the `file`, `youtube` and `credit` fields from puzzle #2 while keeping the candidate’s own start and end.
6. Set the `agent` and `map`, spelled as in `intel.js`. If the event isn’t in `intel.js` yet, add its logo, place and coordinates under the exact event label. Save the clip’s first frame as a 16:9 picture in `stills/`, with every name, team tag and face camera covered, and set `still` to its path. The masks in `blurs` don’t apply to the picture. A puzzle without these skips that round.
7. Test the new entry with a past date in a local working copy, then restore its intended release date before committing. Check the first and last frames, playback after seeking, and **Show names** after finishing.

All times are in **seconds from the start of the original recording**. Coordinates are percentages of the full frame, measured from the top left.

| Field | Format |
| --- | --- |
| `clip` | Source `file` and/or `youtube` video ID, `credit`, `start` and `end` |
| `blurs` | Array of opaque rectangles `[left, top, width, height]`. Append `from, to` for a timed mask. |
| `hide` | Array of `[from, to]` intervals that black out the whole frame |
| `tags` | One track per moving name. Each track contains ordered `[time, left, top, width, height]` keyframes. The player interpolates between them. |
| `clues` | Ordered pairs of `[label, value]` |
| `agent`, `map` | Names from `intel.js`, for the intel screen |
| `still` | Path of the first frame, with the names already covered |
| `stats` | Pairs of `[label, value]` for the player card. Four fit in a row. Without them the card leaves the stats out. |

## Roster and history

The checked-in snapshot has 254 players from VCT 2025 Stage 1. `history.js` adds 16 appearances for 15 players, including some from 2021. Historical coverage is incomplete. Comparisons reflect only the recorded appearances. The active answer is added to search even if absent from the snapshot.

[roster_events.json](roster_events.json) lists events oldest first. Add an exact `event` label and either a VLR stats `url` or a saved HTML `file` relative to the config. Use `region` for a regional league or `regions` keyed by team tag for an international event. Optional `teams` mappings expand team tags.

```sh
python update_players.py --config roster_events.json --output players.js
```

The importer uses Python’s standard library and `curl` for live pages. It merges VLR profile IDs, retains aliases and infers roles from listed agents. Review the generated diff and any unknown teams, flags or agents. Keep curated additions in `history.js` so a refresh preserves them. Check for duplicate appearances as the importer’s coverage grows.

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

With Python and Node.js 20+ installed, run these offline tests from the repository root.

```sh
python -B -m unittest discover -s tests
node --test tests/difficulty.test.js tests/prepare.test.js tests/rules.test.js
```

The suites cover roster parsing, the game rules, the difficulty model, the popularity and fun fact scripts, and preparation helpers. For a gameplay smoke test, open #2 in a fresh browser session, guess **paTiTek**, and check for five tiles including a partial Event match. The first frame should appear. Skip once, check that the clip appears, reload and verify five guesses remain. Finish the puzzle, check the share grid and open the archive. Playing an older day should leave daily stats unchanged.

## Suggested next work

1. Review the six candidates in `part2.js`, then schedule one verified clip per day. Keep the existing understated visual style.
2. Expand historical event coverage and add automated tests for comparisons, archive access, midnight rollover and streaks.
3. Before publishing, choose hosting for approved video files that supports byte ranges. The current static client exposes answers and future puzzle data in source. If spoiler resistance matters, serve only released puzzles and validate guesses on a server.

Fan project. Unaffiliated with Riot Games. Player data comes from [VLR.gg](https://www.vlr.gg/). The two ability icons in `icons/`, the rank icons, agent art, map art and event logos belong to Riot Games. The event logos load from VLR.gg and the rest from [valorant-api.com](https://valorant-api.com/). Clip credits are stored with each puzzle.
