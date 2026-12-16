// One entry per play. To add one, copy a block and change the details.
// All times are in seconds of the original video.
//
// date     Unique release date (YYYY-MM-DD), at local midnight. Use a permanent, unique id.
// event    Same label as the corresponding entry in roster_events.json.
// player   The answer, with the team they were on when they made the play.
// clip     { youtube: "VIDEO_ID" } or { file: "clips/name.mp4" }, plus start and end.
// hide     Stretches to black out: [from, to], for when the view is another player's.
// blurs    Names that stay in one place: [left, top, width, height] in percent of the frame.
//          Add two more numbers, from and to, for names that only show for a while.
//          Give every name in a list the same width, so a long name doesn't stand out.
// tags     Name tags that move: a list of [time, left, top, width, height] per appearance.
//          Positions in between are filled in.
// clues    What each miss unlocks, in order. Players get one more guess than there are clues.
// summary  Shown once the game is over.

window.PUZZLES = [
  {
    id: 2,
    date: "2026-12-15",
    title: "Overtime on Icebox",
    event: "VCT 2024 Masters Shanghai",
    player: { name: "Wo0t", team: "Team Heretics", region: "EMEA", country: "Turkey", role: "Duelist" },
    clip: {
      file: "Most Iconic Clips in VCT History - havens8 (1080p).mp4",
      youtube: "RIk9HWTy_9w", credit: "havens8", start: 388, end: 401.15,
    },
    // Replay HUD. End before the broadcast cuts to the team's celebration.
    blurs: [
      [0, 75, 17.6, 25],
      [62, 8, 38, 6, 389.05, 391],
      [62, 8, 38, 6, 392, 395.3],
      [62, 8, 38, 19, 395.3, 401.15],
    ],
    clues: [
      ["Region", "EMEA"],
      ["Event", "VCT 2024 Masters Shanghai"],
      ["Opponent", "FunPlus Phoenix"],
      ["Nationality", "Turkey"],
      ["Team", "Team Heretics"],
    ],
    summary: "Wo0t kept Team Heretics in the match against FunPlus Phoenix on Icebox at Masters Shanghai 2024.",
  },
  {
    id: 1,
    date: "2026-12-14",
    event: "VCT 2025 EMEA Stage 1",
    title: "An Operator ace on Split",
    player: { id: "17976", name: "florescent", team: "Apeks", region: "EMEA", country: "Canada", role: "Duelist" },
    clip: { youtube: "K9yJrZrUoRI", start: 5.9, end: 36.9, credit: "Flash & Frags | VALORANT" },
    hide: [[0, 5.717], [24.366, 26.95]], // teammates' views, where florescent's name tag floats past
    blurs: [
      // Top of the screen: earlier maps, event, sponsor, then the two teams
      [1.4, 0, 8.1, 2.3],
      [11.8, 0, 8.3, 2.3],
      [68.5, 0, 14, 2.3],
      [88.8, 1.2, 10.3, 6.2],
      [34.5, 2.5, 5.8, 3.2],
      [59.6, 2.3, 5.8, 3.6],
      // Left panel
      [3.9, 51.1, 5.1, 3],
      [3.9, 60.9, 5.1, 3],
      [3.9, 70.8, 5.1, 3],
      [3.9, 80.5, 5.1, 3],
      [3.9, 90.4, 5.1, 3],
      // Right panel
      [91.1, 51.1, 5, 3],
      [91.1, 60.9, 5, 3],
      [91.1, 70.8, 5, 3],
      [91.1, 80.5, 5, 3],
      [91.1, 90.4, 5, 3],
      // Player camera, and the name tag under it
      [24.8, 70.6, 15.8, 15.7],
      [27.6, 89.2, 7.5, 2.7],
      // Kill feed, first fight. Rows move up as old kills drop off, so the times overlap.
      [76.2, 9.2, 6.6, 2.7, 5.4, 13.5],
      [71.6, 9.2, 6.2, 2.7, 12.7, 16],
      [89.4, 9.2, 6.3, 2.7, 5.4, 16],
      [76.2, 12.8, 6.6, 2.7, 5.4, 11.5],
      [71.6, 12.8, 6.2, 2.7, 10.2, 13.9],
      [89.4, 12.8, 6.3, 2.7, 5.4, 13.9],
      [76.2, 16.4, 6.6, 2.7, 7.2, 10.2],
      [71.6, 16.4, 6.2, 2.7, 9.8, 11.4],
      [89.4, 16.4, 6.3, 2.7, 7.2, 11.4],
      // Kill feed, last two kills
      [76.8, 9.2, 6.5, 2.7, 33.4, 38],
      [91.1, 9.2, 4.6, 2.7, 33.4, 38],
      [76.8, 12.8, 6.5, 2.7, 35.5, 38],
      [91.1, 12.8, 4.6, 2.7, 35.5, 38],
      // Banner that says who is planting
      [44.1, 13.2, 6.1, 3, 17.2, 22.2],
      // YouTube's end cards for other videos. The last kill happens between them.
      [2.2, 13, 32.8, 33, 35.2, 38],
      [2.2, 52.4, 32.8, 33.2, 35.2, 38],
      [82, 54.6, 16.2, 28.2, 35.2, 38],
    ],
    tags: [],
    clues: [
      ["Region", "EMEA"],
      ["Event", "VCT 2025 EMEA Stage 1"],
      ["Opponent", "Natus Vincere"],
      ["Nationality", "Canada"],
      ["Team", "Apeks"],
    ],
    summary: "Apeks vs Natus Vincere on Split, VCT 2025 EMEA Stage 1.",
  },
];
