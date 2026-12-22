# VCTdle

VCTdle is a daily VALORANT Champions Tour guessing game. Identify the pro from the agent, map and event, then from the first frame of the clip, then from the muted clip itself, and compare each guess against the mystery player. It runs in the browser with plain HTML, CSS and JavaScript. There are no accounts. Questions, bug reports and business inquiries go to [VCTdle2007@gmail.com](mailto:VCTdle2007@gmail.com). Play on [VCTdle](https://vctdle.org/).

## Run locally

Run `python play.py` (or `py play.py` on Windows) to open [the local preview](http://127.0.0.1:8765/). Use `--no-browser` to start quietly. The page runs from your checkout and streams clips from the live Worker, so playback needs an internet connection. No video download or Cloudflare credentials are needed.

## Cloudflare deployment

Pushes to `main` trigger the **Workers Builds: vctdle** check. [Wrangler](wrangler.jsonc) runs `node build.mjs` and deploys the static game files in `dist/` alongside [site.mjs](site.mjs), which runs [worker.js](worker.js) with the puzzle schedule. `puzzles.js` is not one of the published files, because it has the answers of puzzles that aren't out yet. The Worker answers `/puzzles.js` with only the puzzles up to today (Eastern Time). The production address is [vctdle.org](https://vctdle.org/). `www.vctdle.org` runs the same Worker, and [move.js](move.js) sends its visitors to vctdle.org with their saved games. The old address, `vctdle.phlee2007.workers.dev`, is turned off by `workers_dev` in `wrangler.jsonc`. If you turn it back on, `move.js` does the same for its visitors.

Videos live in the private **Cloudflare R2** bucket `vctdle-clips`, bound to the Worker as `CLIPS`. A request for `/clips/clip-001.mp4` reads the object `clip-001.mp4` at the bucket root. Clips in a `batch N/` folder keep that folder in their address, such as `/clips/batch 2/clip-101.mp4`. The Worker handles byte ranges for seeking. Uploading videos and deploying code are separate operations.

Anyone who knows a clip URL can watch it through the Worker, so cover identifying details in the blurred clip. Upcoming answers can still be read in `puzzles.js` on GitHub while the repository is public. The Worker only serves an unblurred clip (`-unblurred.mp4`) once a puzzle in `puzzles.js` lists it as `reveal` and that puzzle's date has come. Keep the bucket's public r2.dev address off, because it skips that check. If playback fails, the game shows **Unable to load video.** Players can keep guessing.

**Visits** are counted by Cloudflare Web Analytics, without cookies. The script is at the bottom of `index.html`, and the numbers are under **Web Analytics** in the Cloudflare dashboard. If you change what is collected, update the Privacy Policy in `index.html` too.

## What is playable

| Puzzle | Release date (ET) | Source |
| --- | --- | --- |
| [#1](https://vctdle.org/#1) Haven | 2026-12-19 | `clips/clip-001.mp4` |
| [#2](https://vctdle.org/#2) Summit | 2026-12-20 | `clips/clip-010.mp4` |
| [#3](https://vctdle.org/#3) Haven | 2026-12-21 | `clips/batch 2/clip-114.mp4` |
| [#4](https://vctdle.org/#4) Split | 2026-12-22 | `clips/batch 2/clip-126.mp4` |
| [#5](https://vctdle.org/#5) Breeze | 2026-12-23 | `clips/batch 2/clip-123.mp4` |
| [#6](https://vctdle.org/#6) Abyss | 2026-12-24 | `clips/batch 2/clip-127.mp4` |
| [#7](https://vctdle.org/#7) Split | 2026-12-25 | `clips/clip-009.mp4` |

These are the only scheduled puzzles. The solved player card counts down to midnight Eastern Time (America/New_York), when the next scheduled day begins. The homepage shows the latest released puzzle when a day has no new entry. It does not rotate old puzzles into new daily games. The archive and `#<number>` links only open released puzzles. The archive lists every day back to `FIRST_DAY` in `puzzles.js`, which is December 19, 2026, the first day with a puzzle. Days without a puzzle are greyed out.

- **The site opens on a start screen** with the logo, a sample board and a button that plays, continues or shows today's result. On a day without a new puzzle it offers the latest one. Partway through, the tagline says how many guesses you've made. Archive links (`#<number>`) skip it. The ⓘ by the credit line shows a short note and links to Ko-fi.
- **Guesses are unlimited.** Start with the agent, map and event. A wrong guess or skip unlocks the masked **first frame**, then a second unlocks the muted **clip**. Use the tabs to revisit clues. After six misses or skips (`SOUND_AFTER` in `rules.js`), you can unmute. The speaker on the clip mutes it, and pointing at it or tapping it opens a volume slider. The volume is remembered for the next clip. (iPhones and iPads only get the speaker, because they don't let pages set the volume.) The masks stay on while guessing. Solving also unlocks optional audio and name reveal.
- Games previously closed as missed can be resumed. A later archive solve leaves the original daily outcome intact. Shares report the exact total and show up to the last ten turns.
- The board compares **team, country, region and winnings**. Green means the same, gold means some overlap, and red means none. Winnings are career prize money from VLR.gg: gold means within 25% of the answer, and an arrow shows whether the answer earned more or less.
- **/ff?** From Guess 7 (six misses, `FF_AFTER` in `game.js`), **Skip** turns into **/ff?**, grey and yellow on hover. It opens a VALORANT-style surrender vote above the guess box. Four of the five teammates have already voted yes (green), and yours is the last one. **Yes** gives up and shows the answer, which counts as a loss. **No**, or the 15-second timer running out, closes it, and **/ff?** opens it again.
- **The reveal.** After a win or a surrender, closing the player card plays Clove's animation (`reveals/clove.mp4`) over the clip, which replays with the names showing (`clip.reveal`). Every puzzle uses the same one, set by `REVEAL` in `game.js`, which also slows down its start and end (`pace`). The other agents' animations are still in `reveals/` but aren't used. **Hide names** and **Show names** switch between the two. If the unblurred clip can't load, the blurred one stays.
- A wrong guess shakes the guess box at once. The rest of the update waits until the Winnings tile has flipped, and a correct guess keeps the answer out of the side panel until the player card closes.
- Team shows and scores appearances at international Masters, Champions, LOCK//IN and VCT international leagues. League membership is checked per season, so Challengers guest spots do not count. Only players with qualifying appearances can be guessed. Older guesses remain on saved boards. Team search and Region use each eligible player’s full VCT history.
- A correct guess opens the player card with the pro’s headshot, their stats from the event, and share and archive buttons. **Player card** in the result panel reopens it. It also shows the [difficulty](#difficulty-and-fun-facts), which updates live from players' results, and **Our difficulty**, the rank we gave the puzzle before anyone played.
- **On phones** the top bar has the logo and night switch on one row and Archive, How to play, Stats and Donate as four equal boxes under them. The question sits above the guess box, with square enter and Skip buttons beside it.
- **The holiday spike.** A white spike sits next to "Who made this play?" and pulses every two seconds. It spins once around its top right corner when clicked, and at five or more clicks a second it flies off the way it was moving, until the next refresh. Pointing at it or tapping it shows a handwritten "Happy Holidays!" note with a live countdown to the New Year in handwritten numbers. A **Submit your artwork!** box hangs off its bottom right corner and opens the artwork popup. The note says 1/1/27, so it needs a new `icons/holidays.png` next year. It shows from 30 days before New Year's Day until 7 days after, in the player's own time. `game.js` runs it, and its styles are under `.spike` in `style.css`.
- **The Christmas look.** On the same days as the spike, the top bar gets snow along the bottom and a red and white name. In light mode, the sun on the switch melts the snow around it, which stays gone until the page is reloaded. `index.html` puts the class `holiday` on the page on those days.
- The footer links to the **Privacy Policy**, **FAQ**, **Contact us** (bugs, business inquiries and clip creators) and **Donate!** on Ko-fi. **Want to submit your artwork?** by the Riot notice opens its own popup with "(click the spike)" in the bottom left while the spike is showing, the email address, the size and a note to include socials and a credit name. That size, 920 × 1354 px, is double the player card on a computer (460 × 677 px), so update it if the card changes size.
- The switch to the left of **Archive** changes between light and night mode. Each has its own colors and arena photo. The game starts in night mode and remembers the choice.
- Progress lives in `localStorage` under `guess-the-pro:daily:<date>:<id>`, after the game’s old name. Only games finished on their release date count toward daily stats. A missed day breaks a streak. For a fresh test, use a private browser window or clear just that puzzle’s key and reload.

## Where to make changes

| Files | Responsibility |
| --- | --- |
| [index.html](index.html), [style.css](style.css) | Page layout, start screen, dialogs (including Privacy, FAQ and Contact us), responsive styling and feedback legend. The colors of night and light mode are at the top of `style.css`. When you change a CSS or JS file, bump its `?v=` number in `index.html` so browsers fetch the new copy. |
| [icons/home/](icons/home) | The three headshots on the start screen's sample board |
| [move.js](move.js) | Sends visitors of the old address and www to vctdle.org, with their saved games |
| [theme.js](theme.js), [icons/](icons) | The light and night switch in the top bar, which remembers the choice |
| [icons/spike.png](icons/spike.png) | The holiday spike by the question. The countdown and pulse are in `game.js` |
| [icons/holidays.png](icons/holidays.png), [icons/holiday-digits.png](icons/holiday-digits.png) | The handwritten holiday note, and its numbers: 0 to 9 across, one set per countdown wheel down |
| [holiday.css](holiday.css), [icons/holiday/](icons/holiday) | The Christmas look of the top bar, and its snow |
| [arena.jpg](arena.jpg), [crowd.jpg](crowd.jpg) | The backgrounds of night and light mode. `body::before` in `style.css` blurs and dims them. |
| [fonts/](fonts) | Anton and DINish, with their licenses |
| [rules.js](rules.js) | Turn progression, audio unlock, release selection, roster merging, comparisons and streaks |
| [game.js](game.js) | Start screen, search, turns, clues, surrender vote, archive, persistence, sharing and UI events |
| [reveals/](reveals) | The ability animations for the reveal; only Clove's is used. The top half of each video is the color and the bottom half is how solid each pixel is |
| [player.js](player.js), [player.css](player.css) | Clip playback, masking, seek controls and post-game name reveal |
| [puzzles.js](puzzles.js) | Live puzzle schedule, answers and source timestamps |
| [intel.js](intel.js), [stills/](stills) | Agent and map art, event logos and places, and the first frame of each clip |
| [players.js](players.js) | Generated roster and Tier 1 eligibility data |
| [update_players.py](update_players.py), [roster_events.json](roster_events.json) | The script that builds that list, and the events it reads |
| [difficulty.js](difficulty.js) | The difficulty model, with every weight in `MODEL` at the top |
| [popularity.js](popularity.js), [facts.js](facts.js) | Public numbers for the difficulty model, and one fun fact per player |
| [update_popularity.py](update_popularity.py), [popularity_sources.json](popularity_sources.json), [update_facts.py](update_facts.py) | Scripts that refresh those two files, and the accounts and posts to look up |
| [prepare.html](prepare.html), [prepare.js](prepare.js), [prepare.css](prepare.css) | Local clip editor and scan heuristics |
| [clip-checks.js](clip-checks.js), [still.js](still.js) | Duplicate and mask checks shared with tests, plus masked first-frame export |
| [play.py](play.py) | Optional loopback server for development |
| [worker.js](worker.js), [wrangler.jsonc](wrangler.jsonc), [build.mjs](build.mjs) | The Cloudflare website: clips from R2 with seeking, the deployment settings, and the copy of the site files |
| [player-demo.html](player-demo.html) | Standalone YouTube embed experiment, separate from the game |

The browser loads classic scripts in the order at the bottom of `index.html`, except `move.js` and `theme.js`. `move.js` comes first because it may bring saved games from the old address, and `theme.js` is next so that the page never shows in the wrong mode. The data scripts populate `window.PLAYERS`, `window.PUZZLES`, `window.INTEL`, `window.POPULARITY` and `window.FACTS`. The game calls `VCTRules`, `VCTDifficulty` and `window.createPlayer` after those scripts load.

## Prepare the next daily puzzle

1. Verify the match, map, round, player POV, team and agent against the broadcast and VLR stats. Confirm the player has a qualifying Tier 1 team in `players.js`.
2. Trim one MP4 per play. Cover names in the HUD, kill feed and replay shots. Review the full video and export its first frame as a JPEG in `stills/`. The optional [clip editor](http://127.0.0.1:8765/prepare.html) can help check masks and prepare stills.
3. Upload the finished video to the root of `vctdle-clips` with a new name such as `clip-011.mp4`. Use the next unused object key. Check that the corresponding `/clips/` URL on the live site plays and seeks.
4. Add a puzzle to [puzzles.js](puzzles.js). Give it a permanent unique ID, an unused Eastern date in `YYYY-MM-DD` format, match details, player metadata, a summary and stats. Public archive numbers follow release order independently of the ID and video filename.
5. Set `clip.file` to the relative Worker path, for example `clips/clip-011.mp4`. Set `start` to 0 for a trimmed clip and `end` to its duration in seconds. Use `censored: true` only after verifying all names are covered in the MP4. Set `reveal` to the same clip without the blurs, for example `clips/batch 1/clip-011-unblurred.mp4`, with the same length and start.
6. Add any missing event art in [intel.js](intel.js), review [difficulty and fun facts](#difficulty-and-fun-facts), run the tests, and check both the still and clip in the local preview before pushing.

### How repeats are detected

The editor compares each candidate with all scheduled puzzles, including future dates, and the other approved clips in the open batch. It blocks overlapping ranges from the same filename or YouTube ID and the same **VLR match + map + round + player ID** across uploads. Different players in one round are allowed with distinct footage. Add approved batches to `puzzles.js` before starting another batch. Files sitting in Downloads are invisible to the editor.

All times are in **seconds from the start of the uploaded MP4**. Coordinates are percentages of the full frame, measured from the top left.

| Field | Format |
| --- | --- |
| `matchId`, `round` | Numeric VLR match ID as a string, and the one-based round number on the map including overtime |
| `clip` | Worker path in `file`, `start`, `end` and `censored`. Optional `reveal` is the unblurred clip for after the game. Optional `credit` and `youtube` identify the source for the post-game credit. |
| `blurs` | Array of opaque rectangles `[left, top, width, height]`. Append `from, to` for a timed mask. |
| `hide` | Array of `[from, to]` intervals that black out the whole frame |
| `tags` | One track per moving name. Each track contains ordered `[time, left, top, width, height]` keyframes. The player interpolates between them. |
| `agent`, `map` | Names from `intel.js`, for the intel screen |
| `still` | Path of the first frame, with the names already covered |
| `stats` | Pairs of `[label, value]` for the player card. Four fit in a row. Without them the card leaves the stats out. |

## Player list

`players.js` has 1,576 players from 171 VCT events, from 2021 to Valorant Champions 2026. The importer uses VLR.gg stats and stores `tier1Teams` when the teams that count for the board differ from the full search history in `teams`. A role is a main one if it makes up at least a quarter of their maps. The current roster has 586 eligible players.

[roster_events.json](roster_events.json) lists the events, oldest first. To add one, put it at the end with the label used in `puzzles.js`, its VLR.gg stats page as `url`, and a `region` unless it is international. Then run:

```sh
python update_players.py
```

The script uses Python’s standard library and `curl`. The first run reads every page, which takes about an hour, and can be stopped and started again. Pages of finished events are kept in `.vlr-cache`, so later runs only read what is new. Don’t commit that folder. Check the changes to `players.js` before committing them. `python update_players.py --help` describes the other event settings.

[history.js](history.js) is left over from an earlier, smaller list. The game no longer loads it.

## Difficulty and fun facts

Both work for any player with a VLR.gg profile. The number in the profile’s address is the player’s ID.

**Difficulty** uses VALORANT’s nine ranks, from **Iron** (easiest) to **Radiant** (hardest). The card shows all nine icons in a line, with the puzzle’s rank big.

Once 20 people have finished a puzzle, its rank comes from how they did: more guesses (skips count) and more surrenders make it harder. The card checks for new results every 10 seconds while it's open. The cut-offs are in `MODEL.results` in `difficulty.js`. Each finished game sends the Worker its puzzle, guess count, whether it was solved and a random id the browser keeps, so a game counts once. They're stored in the D1 database `vctdle-results` (table in [results.sql](results.sql)), and `/api/difficulty/<puzzle id>` adds them up. One internet connection can send 10 results a minute (`ratelimits` in [wrangler.jsonc](wrangler.jsonc)). Cloudflare counts this per location and approximately. The game sends a refused result again after a minute, or when the puzzle is next opened. The first guess or skip is sent to `/api/start` and stored once per game in the `starts` table, so we can see how many people start a puzzle but don't finish. The query is in `results.sql`; the site doesn't show it. Each game also sends the pros it guessed (their `vlr:` key), stored once per game in the `picks` table, so each guess row can show how many games guessed that pro, under their name. Those show at any count, unlike the player count, which waits for 100. Local play with `play.py` reads the real totals but never adds to them.

Before then, and in the card's **Our difficulty** section, the rank is the one we picked, from `prediction` in puzzles.js (for example `prediction: "Gold"`). We fill these in in the **Our prediction** column of `VCTdle clips.xlsx`, then run `python3 tools/predictions.py` to copy them into puzzles.js (it needs `pip3 install openpyxl`). A puzzle without one gets a rank from how famous the clip and the player are. A famous clip of a famous player is easy. The model combines two scores:

- The clip: views, likes, comments, reposts, shares and saves on YouTube, Twitch, X and TikTok.
- The player: followers on those four and Instagram.

A clip with no numbers from any post counts as **Radiant** until you add one. A clip with numbers also needs the player’s followers on Twitch, X or Instagram, or it says **Not rated yet**. List the biggest posts of the clip, such as the official ones. A small repost on its own makes the clip look unknown. In `popularity.js`, `null` means unknown and is estimated from the other numbers. `0` means zero. The weights are in `MODEL` in `difficulty.js`.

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

**Fun facts** are no longer on the player card. The script and `facts.js` are kept for later. They come from the player’s VLR.gg profile. The script finds everything it can say, scores each fact by how interesting and how rare it is, and keeps the best one. Without IDs it covers the players in `puzzles.js`. `--show` prints every candidate and saves nothing. A player with nothing interesting enough is left out. To use a fact from an interview, write it in `facts.js` with its source and the kind `interview`, and remove the player’s automatic one. The script never overwrites those.

## Verify changes

With Python and Node.js 20+ installed, run these offline tests from the repository root.

```sh
python -B -m unittest discover -s tests
node --test
```

For a gameplay smoke test, open the homepage in a fresh browser session and check the start screen, then press Play. Skip once for the first frame and again for the clip. Verify that turn seven offers optional sound, that **Skip** has turned into **/ff?**, that it opens the vote and **No** closes it, and that turn eight still accepts guesses. Reload, solve, check the share grid and open the archive. Playing an older day should leave daily stats unchanged. Switch themes and reload to check that the choice stays.

## Credits

Fan project. Unaffiliated with Riot Games. Player data comes from [VLR.gg](https://www.vlr.gg/). The two ability icons in `icons/`, the rank icons, agent art, map art and event logos belong to Riot Games. The event logos load from VLR.gg and the rest from [valorant-api.com](https://valorant-api.com/). Clip credits are stored with each puzzle. Creators who want a credit changed or a clip removed can email [VCTdle2007@gmail.com](mailto:VCTdle2007@gmail.com).
