# VCTdle

VCTdle is a daily VALORANT Champions Tour guessing game. Watch a muted highlight, identify the pro, and compare each guess against the mystery player. The web app currently uses the title **Guess the Pro**. It runs in the browser with plain HTML, CSS and JavaScript. There is no build step, backend, account system or hosted deployment.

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

These are the only scheduled puzzles. Each becomes available at local midnight. The homepage shows the latest released puzzle when a day has no new entry. It does not rotate old puzzles into new daily games. The archive and `#<id>` links only open released puzzles.

- Each wrong guess or skip costs a turn and reveals the next clue. Five clues give six turns. Only the correct player wins.
- The board compares **team, region, nationality, event and main roles**. A check means identical known values, ≈ means some overlap, and × means no overlap. Expand a tile with multiple values to see the full list.
- Teams, events and roles use recorded history. Region and nationality prefer the clip’s event and fall back to the latest roster entry. The player attached to a puzzle supplies the answer’s match-time details.
- A correct guess opens the player card with the pro’s headshot, their stats from the event, and share and archive buttons. **Player card** in the result panel reopens it. Difficulty and Fun fact are placeholders.
- Progress lives in `localStorage` under `guess-the-pro:daily:<date>:<id>`. Only games finished on their release date count toward daily stats. A missed day breaks a streak. For a fresh test, use a private browser window or clear just that puzzle’s key and reload.

## Where to make changes

| Files | Responsibility |
| --- | --- |
| [index.html](index.html), [style.css](style.css) | Page layout, dialogs, responsive monochrome styling and feedback legend |
| [rules.js](rules.js) | Release selection, roster merging, comparisons and streak calculations |
| [game.js](game.js) | Search, turns, clues, archive, persistence, sharing and UI events |
| [player.js](player.js), [player.css](player.css) | Clip playback, masking, seek controls and post-game name reveal |
| [puzzles.js](puzzles.js) | Live puzzle schedule, answers, clues and source timestamps |
| [players.js](players.js), [history.js](history.js) | Generated roster snapshot and manually verified historical appearances |
| [prepare.html](prepare.html), [prepare.js](prepare.js), [prepare.css](prepare.css) | Local clip editor and scan heuristics |
| [play.py](play.py) | Optional loopback server for development |
| [player-demo.html](player-demo.html) | Standalone YouTube embed experiment, separate from the game |

The browser loads classic scripts in the order at the bottom of `index.html`. The data scripts populate `window.PLAYERS`, `window.EXTRA_HISTORY` and `window.PUZZLES`. The game calls `VCTRules` and `window.createPlayer` after those scripts load.

## Prepare the next daily puzzle

Two sets of unfinished work are checked in. Neither is loaded by the game.

- [clip-drafts.json](clip-drafts.json) holds 33 automatically suggested ranges from the havens8 compilation. Camera switches can split one play into several ranges. A range can also contain multiple plays.
- [part2.js](part2.js) holds six manually drafted candidates from the same compilation with clues, answers and estimated masks. They still need visual review, source fields, permanent IDs and release dates.

1. Open [the clip editor](http://127.0.0.1:8765/prepare.html), choose the original MP4, then use **Load ranges** to open `clip-drafts.json`. Confirm replacement to resume without rescanning. For a different local compilation use **Scan video**. A YouTube URL alone supports manual timestamps only.
2. Trim, split or merge ranges. Check the scoreboard, kill feed, nameplates, face camera, replays and POV switches. Draw or remove masks and adjust their times. Preview the sequence at normal speed and seek across each cut.
3. Mark checked clips as reviewed and download the reviewed JSON. This exports timestamps and masks, leaving the original recording intact. **Download all drafts** saves unfinished work. The editor cannot import moving tag tracks. Edit those directly in the puzzle data.
4. Copy a complete object in `puzzles.js` and replace its clip and mask data with the reviewed values. Give it a unique permanent `id` and an unused local `date` in `YYYY-MM-DD` format. Changing either later changes the saved-game key.
5. Set a spoiler-free title, the exact event label, the player’s match-time details, ordered clues and a post-game summary. Include the VLR player ID if known, and the player’s `stats` from the event’s VLR stats page. For a `part2.js` candidate, copy the `file`, `youtube` and `credit` fields from puzzle #2 while keeping the candidate’s own start and end.
6. Test the new entry with a past date in a local working copy, then restore its intended release date before committing. Check the first and last frames, playback after seeking, and **Show names** after finishing.

All times are in **seconds from the start of the original recording**. Coordinates are percentages of the full frame, measured from the top left.

| Field | Format |
| --- | --- |
| `clip` | Source `file` and/or `youtube` video ID, `credit`, `start` and `end` |
| `blurs` | Array of opaque rectangles `[left, top, width, height]`. Append `from, to` for a timed mask. |
| `hide` | Array of `[from, to]` intervals that black out the whole frame |
| `tags` | One track per moving name. Each track contains ordered `[time, left, top, width, height]` keyframes. The player interpolates between them. |
| `clues` | Ordered pairs of `[label, value]` |
| `stats` | Pairs of `[label, value]` for the player card. Four fit in a row. Without them the card leaves the stats out. |

## Roster and history

The checked-in snapshot has 254 players from VCT 2025 Stage 1. `history.js` adds 16 appearances for 15 players, including some from 2021. Historical coverage is incomplete. Comparisons reflect only the recorded appearances. The active answer is added to search even if absent from the snapshot.

[roster_events.json](roster_events.json) lists events oldest first. Add an exact `event` label and either a VLR stats `url` or a saved HTML `file` relative to the config. Use `region` for a regional league or `regions` keyed by team tag for an international event. Optional `teams` mappings expand team tags.

```sh
python update_players.py --config roster_events.json --output players.js
```

The importer uses Python’s standard library and `curl` for live pages. It merges VLR profile IDs, retains aliases and infers roles from listed agents. Review the generated diff and any unknown teams, flags or agents. Keep curated additions in `history.js` so a refresh preserves them. Check for duplicate appearances as the importer’s coverage grows.

## Verify changes

With Python and Node.js 20+ installed, run these offline tests from the repository root.

```sh
python -B -m unittest discover -s tests
node --test tests/prepare.test.js
```

The suites cover roster parsing and preparation helpers. For a gameplay smoke test, open #2 in a fresh browser session, guess **paTiTek**, and check for five tiles including a partial Event match. Skip once, reload and verify four guesses remain. Finish the puzzle, check the share grid and open the archive. Playing an older day should leave daily stats unchanged.

## Suggested next work

1. Review the six candidates in `part2.js`, then schedule one verified clip per day. Keep the existing understated visual style.
2. Expand historical event coverage and add automated tests for comparisons, archive access, midnight rollover and streaks.
3. Before publishing, choose hosting for approved video files that supports byte ranges. The current static client exposes answers and future puzzle data in source. If spoiler resistance matters, serve only released puzzles and validate guesses on a server.

Fan project. Unaffiliated with Riot Games. Player data comes from [VLR.gg](https://www.vlr.gg/). Clip credits are stored with each puzzle.
