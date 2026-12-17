# VCTdle release runbook

## Prepare offline

From the trusted project root, with Node 20+ and Python 3.9+ installed, run:

```sh
node release-check.mjs
node --test tests/*.test.js tests/*.test.mjs
python -B -m unittest discover -s tests
node build.mjs
```

On shells without glob expansion, use `node --test tests` or pass the individual files in the top-level tests directory. Avoid running unrelated copies in nested checkouts.

- `node release-check.mjs 2026-12-17` checks a specific launch date instead of today's local date. Exit 1 signals data errors, missing files, or gaps in the proposed 14-day runway. Exit 2 signals a bad date argument. This is a planning check, independent of the deployment build.
- Run against a local media library. The inventory checks file names, signatures, roster IDs, duplicate dates and plays, intel, timing and mask metadata. It reads the MP4 movie header and reports up to 0.2 seconds of trailing padding because the player clamps playback to the file duration. Larger overruns fail. It does not decode media, verify external match details or query R2. An unpopulated local clips directory will produce missing-file errors even if staging works.
- The Dec 17–30, 2026 queue is a private proposal. Review each entry before exposing it. Keep the source backup separate and check for conflicting IDs before combining any schedules.
- Inspect the build output. Include game assets only. Drafts, keys, backups, developer tools, nested projects and raw compilations must stay out. Treat all data shipped in browser scripts as public.
- Keep released IDs and dates unchanged so saved histories still match. Refill the calendar weekly. Aim for 14 consecutive approved days and one spare. If launch slips, recheck from the new date before announcing.

## Review every scheduled play

Track the puzzle ID, date, clip filename, match link, reviewer and outcome privately. Resolve each issue before promoting a draft.

1. Confirm the answer, aliases, map, agent, event, teams, exact round and stats against the source. Check that guessing the player works.
2. Inspect the still and full clip, including first and last frames and seeking. Look for names in scoreboards, floating tags, replays, kill feed, subtitles and reflections. Listen for premature audio reveals. A censored flag alone proves nothing.
3. Verify normal gameplay without a local file. Label limited demos separately. Review the older #1 and #2 especially, because their original sources lack a standalone hosted clue.
4. After the hosted media is ready, verify it on a protected staging hostname. Check that GET, HEAD, range seeking and replay work on desktop and mobile, and that unavailable clips allow continued play. An unapproved object must remain unreachable. Keep a backup of each previous clip outside the served namespace.

## Protected rehearsal

- Confirm the intended staging and production hostnames, Worker routes, preview links, old Pages sites and direct bucket endpoints. Check access from a signed-out browser. Keep public routes off until explicitly launching. Choose the final HTTPS origin before inviting players because browser history stays with the origin.
- Verify MFA, scoped deployment access, secret handling and log retention. Record the known-good Worker deployment ID, source revision, previous routing and media versions. Check plan usage and configure request, error and billing alerts. Measure bytes transferred by a full play and a seek on a phone.
- On a clean profile, play, skip twice, seek, unlock sound, solve and share. Read the copied result for spoilers. Refresh, reopen stats, then play from the archive. Repeat with slow requests, blocked storage, two tabs, keyboard navigation and an actual phone. Review overnight rollover in two time zones and a sleeping tab.
- Invite a small private pilot. Fix any missing answers, lost history, blank clues or unintended public access before release.

## Cutover and rollback

1. After launch approval, expose only the chosen hostname. Verify redirects, HTTPS, headers, first load and clip playback over cellular. Check the daily date and a returning browser's saved results. Monitor Worker failures and R2 usage before announcing more widely.
2. If private material appears, disable the affected routes first. Remove the offending object or asset and purge any affected caches. Rotate any exposed credentials. Disabling only workers.dev does not close other routes.
3. On gameplay regression, pause automatic deployments and restore the last working Worker deployment with its assets. Restore changed R2 objects and routes separately. Do not clear players' browser storage. Recheck a new visit and a returning save. Reconcile the source branch with the rollback before resuming automatic builds.
4. Check the first rollover, watch support reports and review performance after one week. Request counts alone cannot tell you how many distinct players returned.
