---
name: vctdle-clip
description: Turn a raw VALORANT pro clip into a VCTdle puzzle. Covers blurring names, kill feeds, sponsors and region-coloured broadcast borders, crossfading over long waits when asked, checking the match facts, the first-frame still, the puzzles.js entry, moving release dates, uploading to R2, the private spreadsheet and publishing. Use when asked to add, blur, mask, schedule, reschedule or publish a clip or puzzle.
---

# Add a clip to VCTdle

Follow [AGENTS.md](../../../AGENTS.md) and "Publish a puzzle" in [README.md](../../../README.md). This skill adds how to do it.

**This repository is public.** Never put the spreadsheet link, an unscheduled answer or working files in it. Work in a scratch folder. A pushed `puzzles.js` shows upcoming answers to anyone reading GitHub, so tell the user if they seem unaware.

## 1. Settle what the user decides

Take these from the request, and ask only for what is missing: the source file, the release date, whether other puzzles move, and the predicted difficulty (Iron to Radiant). Never invent a prediction or a date.

## 2. Check the facts

- Find the match on VLR.gg. Confirm the match ID, map, round, score before the round, agent, team at the time, opponent, stage and event stats. Match the kills and score on screen to the round.
- The player ID must be in `players.js`. The event needs an entry in `intel.js`, or `tests/rules.test.js` fails. Copy a similar event: regional ones have a logo and no place.
- Look for the same match, map, round and player in `puzzles.js`.
- The next clip number is one above the highest in the spreadsheet and `puzzles.js`. The `id` is the same number.

## 3. Blur

Set up once in the scratch folder: `python -m venv venv`, then install `opencv-python-headless numpy imageio-ffmpeg`. The last one includes ffmpeg.

Go through the whole source with contact sheets, then zoom in on each area with `--crop`:

```sh
python mask.py sheet source.mp4 sheet.jpg --step 15
python mask.py sheet source.mp4 feed.jpg --from 80 --to 100 --step 1 --crop 1400,80,520,260
```

Cover everything that narrows down the player, team, region or event:

- Player and team names in the HUD, kill feed, scoreboard, spectator panel and ACE or clutch banners
- Location pings and labels, if a mask cuts through them. Cover all of one or none of it
- Teammate name tags in the world, including half-faded ones
- Team logos, sponsors, event logos and player cameras
- **The broadcast border, if its colour shows the region**
- Anything that only shows for a few frames: cuts, dissolves, feed rows sliding in, the scoreboard opening

**In the kill feed, cover only the names.** Players should see which agent eliminated which, so keep both agent portraits, the weapon and the headshot icon in every row. Give each name its own box:

- Read the source feed on every frame from the first kill to the **last frame of the clip**. Each kill can add a row below the ones you have covered.
- Note the frames where rows slide in, move up and fade. Rows jump to a new height when an old one leaves, so end one box and start the next on that exact frame.
- Names differ in width, so set the x range for each row. A row sliding in needs its own boxes for those frames.

Leave the agent, map, score, timer and crosshair visible. Check with the user before hiding more than that, or before adding anything to the picture.

Write `masks.json` (format at the top of [mask.py](mask.py)) and render:

```sh
python mask.py render source.mp4 masks.json out clip-NNN
```

It writes the masked clip, the `-unblurred` reveal with the same timing, and the still. The first render of 13 seconds of 1080p60 with moving tags took 17 seconds on 8 cores. After that it only redoes the two-second parts that changed, so fixing one box takes about 3 seconds.

**Try fixes without rendering.** This shows the covered picture for any frames in about 2 seconds:

```sh
python mask.py sheet source.mp4 try.jpg --masks masks.json --from 320 --to 349 --step 1 --crop 500,560,520,200
```

Get the boxes right that way, then render once. Keep `masks-cache` next to `masks.json` until the clip is published. It holds what makes this fast.

- `boxes` are for text that stays put. Start them a few frames early and end them a few late.
- `tags` are for names that move. Use a readable example of each name, taken from the same video you render. `ignore` the minimap, feed and scoreboard. Add `boxes` for the frames it misses. Set `area` to the part of the picture where tags appear, to make the search faster.
- Cover a camera or sponsor with one box over the whole thing, frame included. Boxes more than 80 pixels high and wide fade into the picture around them. Leave out of `sides` any edge with a feed row or other HUD within 12 pixels.
- `border` is for a coloured frame. Set `from` to after it has slid in, and add `boxes` for the slide itself.

To redo only the camera and sponsor covers of a finished clip, render the masked clip itself with a `masks.json` that has just those boxes, and add `--no-reveal`. That can't bring back anything that was hidden. Keep the unblurred file as it is.

### Crossfade over long waits, only when asked

**Only do this when the user asks for it.** Otherwise leave the clip at its full length. When asked, cut out the parts where nothing happens for about 5 seconds or more, and join the two sides with a half-second crossfade. Nothing happening means no kill, fight, ability or play that leads to the next kill. Shorter waits stay in.

1. Find the waits while going through the contact sheets. Keep every kill, about a second before each fight and about a second after each kill, so its feed row can be read.
2. The fade uses the last 30 frames of one part and the first 30 of the next. Both must be free of action.
3. Keep the clip's starting point unless the user asks to move it.
4. Render the whole source first, then cut the result. Frames that get cut need no masks, but every frame that stays does, including those in a fade.

```sh
python mask.py cut out clip-NNN final --keep 0-374,885-1163
```

It cuts the masked and unblurred clips at the same frames, writes the still again and prints where each fade is. Use the files in `final` from here on. Tell the user what was cut and how long it was.

## 4. Check the blur

This is the step that catches spoilers. Names have survived a first pass in single frames.

Start with the automatic check:

```sh
python mask.py check source.mp4 masks.json out clip-NNN
```

It searches every frame of the finished clip for the names in `tags` and the text under each small box, and lists where they can still be read. It also catches a feed row that moved out from under its box. Look at every place on `out/check/leaks-0.jpg` (source left, finished clip right). Some are harmless, such as a location ping or scenery. Then look through the `names` sheets, which show every moving name before and after.

**It only finds text that is already covered somewhere.** A name nobody noticed, a logo or a camera won't be listed, so still do the rest:


- Check these areas of the **masked** clip on every frame, from first to last: the kill feed, the side panels, and the middle of the picture where name tags float. Use `--step 1` with `--crop`, and `--columns` to fit more narrow crops on a sheet.
- The top bar, sponsor corner and bottom bar don't move, so `--step 10` is enough there, plus `--step 1` around cuts and banners.
- Look hardest where text is easy to miss: beside muzzle flashes, over the gun, during fast camera turns, and in the frames just before and after a tag is covered. One readable frame is a leak, even if it is only a team tag.
- Keep each sheet small enough to read the letters. Split a long range over several sheets.
- If the user asks for subagents, give each one a range of frames. Have them report frame numbers and what is readable, then check those frames yourself.
- Compare with the source at the same frames. Look for partial letters, coloured edges and a mask that arrives late or leaves early.
- Check that both videos have the same frame count and length.
- After a cut, look at every frame of each fade in the final masked clip. No name should show through, and no kill should be missing.
- After any fix, render again, run `check` again and look at the fixed frames again, with a few frames on each side.
- In the feed, also check that no mask covers a portrait or weapon.
- Show the user the masked clip before publishing. Say which parts you looked at frame by frame and which you sampled.

## 5. Schedule

Another session may be using the main checkout. Run `git status` first. If it is on another branch or has changes, work in a separate worktree made from `origin/main`, and don't merge or pull in the main checkout.

- Save the still as `stills/NNN.jpg` (1280 × 720).
- Copy a recent `puzzles.js` entry with `clip.reveal` and `censored: true`. `end` is the length of the final clip, after any cut, rounded down to a tenth of a second.
- If the date leaves days without a puzzle, tell the user which. The home page offers the latest clip on those days.
- When dates move, change every affected entry. **Never change the ID or date of a puzzle that is already out**, because saves depend on them. Today counts as out. Use Eastern dates.
- Fetch before pushing. If `origin/main` has moved, rebase and run the tests again.
- Run both test suites from the README. Look over the diff: only `puzzles.js`, `intel.js` and the still should change.

## 6. Upload

Upload both files to the private `vctdle-clips` R2 bucket, without the `clips/` prefix in the key:

```sh
wrangler r2 object put "vctdle-clips/batch N/clip-NNN.mp4" --file clip-NNN.mp4 --content-type video/mp4 --remote
wrangler r2 object put "vctdle-clips/batch N/clip-NNN-unblurred.mp4" --file clip-NNN-unblurred.mp4 --content-type video/mp4 --remote
```

- Run Wrangler outside the repository. If the login has several accounts, set `CLOUDFLARE_ACCOUNT_ID` to the one with the bucket. The user signs in, not you.
- The masked clip is reachable by URL as soon as it is uploaded and is cached for an hour. Upload only a checked one.
- Download both again and compare their hashes with the local files.

## 7. Publish

Push to `main` only when the user says so. It deploys the site. Then check:

- The Workers build for that commit succeeded.
- The masked clip and `/stills/NNN.jpg` load from vctdle.org.
- `/puzzles.js` on the site does **not** list the new or moved puzzles before their dates.
- The `-unblurred` clip returns 404 until its release date.

## 8. Spreadsheet

Get the link from the user or from memory. Update **Clips** to match `puzzles.js`: one row for the new clip, plus the date of every puzzle that moved. Set **Status** to `In puzzles.js`. Copy the format of the row above, including the `HYPERLINK` formula under **Link**. A blank prediction would clear the one in `puzzles.js` at the next import.

In Excel for the web through a browser tool:

- Pasting may be blocked. Select the last row and the empty one below, then press Ctrl+D to copy the row down.
- **Wait for the copy to finish** (about 5 seconds). Then click the new row's first cell and check its address in the name box before pressing Delete. While the sheet is busy it ignores the click, and Delete clears the row above.
- Work through a few cells at a time, then take a screenshot. Wait about 2 seconds after each Tab.
- Typing over a selected cell can be lost. Press Delete, then F2, type, and press Tab.
- For the **Link** formula, clear the cell and check that it is empty before typing. Otherwise the new formula is added to the old one and the cell shows `TRUE`.
- **Status** has a dropdown that saves its highlighted option instead of the typed text. Click the option. If the row above already says `In puzzles.js`, leave the copied value.
- Type scores with a leading apostrophe (`'1-2`), or they turn into dates.
- Under **Match**, write regular season matches as `Week N`.
- Read every changed cell again after the page shows **Saved**.

## 9. Report

Say what is live, the release dates that changed, what was checked, and anything that was sampled or skipped.
