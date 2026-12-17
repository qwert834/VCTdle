// One entry per play. To add one, copy a block and change the details.
// All times are in seconds of the original video.
//
// date     Unique release date (YYYY-MM-DD), at local midnight. Use a permanent, unique id.
// event    Same label as the corresponding entry in roster_events.json.
// matchId  Numeric VLR match ID. Together with map, round and player.id it identifies the play.
// round    One-based round on this map, including overtime.
// player   The answer, with the team they were on when they made the play.
// agent    The agent they played and the map, spelled as in intel.js. Both show in the first round,
// map      with the event's logo and place, which are in intel.js too.
// still    The first frame of the clip, shown in the second round. Cover the names in the picture itself.
// clip     { youtube: "VIDEO_ID" } or { file: "clips/name.mp4" }, plus start and end.
//          Add censored: true if every name is already covered in the uploaded video itself.
//          It then needs no blurs, and YouTube can play it before the puzzle is solved.
// hide     Stretches to black out: [from, to], for when the view is another player's.
// blurs    Names that stay in one place: [left, top, width, height] in percent of the frame.
//          Add two more numbers, from and to, for names that only show for a while.
//          Give every name in a list the same width, so a long name doesn't stand out.
// tags     Name tags that move: a list of [time, left, top, width, height] per appearance.
//          Positions in between are filled in.
// summary  Shown once the game is over.
// stats    For the player card after a win: [label, value] pairs from the event's VLR stats page.
//          Four fit in a row. The headshot and profile link come from the player's id.

// The archive lists every day back to this one. Days without a puzzle are greyed out.
window.FIRST_DAY = "2026-12-05";

window.PUZZLES = [
  {
    id: 12,
    matchId: "754735", round: 12,
    date: "2026-12-16",
    title: "A clutch on Summit",
    event: "Valorant Champions 2026",
    player: { id: "29242", name: "erde", team: "LOUD", region: "Americas", country: "Chile", role: "Sentinel" },
    agent: "Sage", map: "Summit", still: "stills/12.jpg",
    clip: { file: "clips/clip-010.mp4", start: 0, end: 25.6, censored: true },
    summary: "erde won round 12 for LOUD against NRG on Summit, Valorant Champions 2026.",
    stats: [["ACS", "224"], ["K:D", "1.28"], ["ADR", "149.7"], ["Most kills", "26"]],
  },
  {
    id: 2,
    matchId: "348462", round: 30,
    date: "2026-12-15",
    title: "Overtime on Icebox",
    event: "VCT 2024 Masters Shanghai",
    player: { id: "21328", name: "Wo0t", team: "Team Heretics", region: "EMEA", country: "Turkey", role: "Duelist" },
    agent: "Jett", map: "Icebox", still: "stills/2.jpg",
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
    summary: "Wo0t kept Team Heretics in the match against FunPlus Phoenix on Icebox at Masters Shanghai 2024.",
    stats: [["ACS", "247"], ["K:D", "1.21"], ["ADR", "158.5"], ["Most kills", "37"]],
  },
  {
    id: 1,
    matchId: "459833", round: 5,
    date: "2026-12-14",
    event: "VCT 2025 EMEA Stage 1",
    title: "An Operator ace on Split",
    player: { id: "17976", name: "florescent", team: "Apeks", region: "EMEA", country: "Canada", role: "Duelist" },
    agent: "Yoru", map: "Split", still: "stills/1.jpg",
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
    summary: "Apeks vs Natus Vincere on Split, VCT 2025 EMEA Stage 1.",
    stats: [["ACS", "238"], ["K:D", "1.11"], ["ADR", "151.7"], ["Most kills", "27"]],
  },
  {
    id: 11,
    matchId: "670469", round: 15,
    date: "2026-12-13",
    title: "A clutch on Split",
    event: "VCT 2026 Masters London",
    player: { id: "7378", name: "Jinggg", team: "Paper Rex", region: "Pacific", country: "Singapore", role: "Duelist" },
    agent: "Raze", map: "Split", still: "stills/11.jpg",
    clip: { file: "clips/clip-009.mp4", start: 0, end: 19.3, censored: true },
    summary: "Jinggg won round 15 for Paper Rex against Team Vitality on Split, VCT 2026 Masters London.",
    stats: [["ACS", "226"], ["K:D", "1.19"], ["ADR", "153.8"], ["Most kills", "30"]],
  },
  {
    id: 10,
    matchId: "753449", round: 5,
    date: "2026-12-12",
    title: "A clutch on Abyss",
    event: "Valorant Champions 2026",
    player: { id: "5554", name: "PROFEK", team: "Team Vitality", region: "EMEA", country: "Poland", role: "Controller" },
    agent: "Astra", map: "Abyss", still: "stills/10.jpg",
    clip: { file: "clips/clip-008.mp4", start: 0, end: 10.5, censored: true },
    summary: "PROFEK won round 5 for Team Vitality against Global Esports on Abyss, Valorant Champions 2026.",
    stats: [["ACS", "175"], ["K:D", "0.97"], ["ADR", "116.9"], ["Most kills", "22"]],
  },
  {
    id: 9,
    matchId: "729747", round: 6,
    date: "2026-12-11",
    title: "A clutch on Ascent",
    event: "VCT 2026 Americas Stage 2",
    player: { id: "8286", name: "GLYPH", team: "ENVY", region: "Americas", country: "Philippines", role: "Initiator" },
    agent: "Sova", map: "Ascent", still: "stills/9.jpg",
    clip: { file: "clips/clip-007.mp4", start: 0, end: 10.9, censored: true },
    summary: "GLYPH won round 6 for ENVY against Sentinels on Ascent, VCT 2026 Americas Stage 2.",
    stats: [["ACS", "172"], ["K:D", "0.90"], ["ADR", "112.5"], ["Most kills", "19"]],
  },
  {
    id: 8,
    matchId: "730546", round: 9,
    date: "2026-12-10",
    title: "A clutch on Sunset",
    event: "VCT 2026 Pacific Stage 2",
    player: { id: "13784", name: "Killua", team: "FULL SENSE", region: "Pacific", country: "Thailand", role: "Initiator" },
    agent: "Fade", map: "Sunset", still: "stills/8.jpg",
    clip: { file: "clips/clip-006.mp4", start: 0, end: 6.0, censored: true },
    summary: "Killua won round 9 for FULL SENSE against Rex Regum Qeon on Sunset, VCT 2026 Pacific Stage 2.",
    stats: [["ACS", "195"], ["K:D", "0.98"], ["ADR", "131.5"], ["Most kills", "24"]],
  },
  {
    id: 7,
    matchId: "698903", round: 20,
    date: "2026-12-09",
    title: "A clutch on Sunset",
    event: "VCT 2026 Pacific Stage 2",
    player: { id: "25255", name: "primmie", team: "FULL SENSE", region: "Pacific", country: "Thailand", role: "Sentinel" },
    agent: "Veto", map: "Sunset", still: "stills/7.jpg",
    clip: { file: "clips/clip-005.mp4", start: 0, end: 5.6, censored: true },
    summary: "primmie won round 20 for FULL SENSE against ZETA DIVISION on Sunset, VCT 2026 Pacific Stage 2.",
    stats: [["ACS", "235"], ["K:D", "1.23"], ["ADR", "152.6"], ["Most kills", "31"]],
  },
  {
    id: 6,
    matchId: "734303", round: 6,
    date: "2026-12-08",
    title: "A clutch on Haven",
    event: "VCT 2026 Americas Stage 2",
    player: { id: "21251", name: "blowz", team: "LEVIATÁN", region: "Americas", country: "Brazil", role: "Initiator" },
    agent: "Sova", map: "Haven", still: "stills/6.jpg",
    clip: { file: "clips/clip-004.mp4", start: 0, end: 5.0, censored: true },
    summary: "blowz won round 6 for LEVIATÁN against MIBR on Haven, VCT 2026 Americas Stage 2.",
    stats: [["ACS", "171"], ["K:D", "1.02"], ["ADR", "114.1"], ["Most kills", "18"]],
  },
  {
    id: 5,
    matchId: "594762", round: 16,
    date: "2026-12-07",
    title: "A clutch on Abyss",
    event: "VCT 2026 EMEA Kickoff",
    player: { id: "8376", name: "seven", team: "PCIFIC Esports", region: "EMEA", country: "Mexico", role: "Initiator" },
    agent: "KAY/O", map: "Abyss", still: "stills/5.jpg",
    clip: { file: "clips/clip-003.mp4", start: 0, end: 7.4, censored: true },
    summary: "seven won round 16 for PCIFIC Esports against ULF Esports on Abyss, VCT 2026 EMEA Kickoff.",
    stats: [["ACS", "219"], ["K:D", "1.04"], ["ADR", "141.7"], ["Most kills", "27"]],
  },
  {
    id: 4,
    matchId: "596403", round: 12,
    date: "2026-12-06",
    title: "A clutch on Corrode",
    event: "VCT 2026 Americas Kickoff",
    player: { id: "21668", name: "Verno", team: "MIBR", region: "Americas", country: "United States", role: "Initiator" },
    agent: "Sova", map: "Corrode", still: "stills/4.jpg",
    clip: { file: "clips/clip-002.mp4", start: 0, end: 9.5, censored: true },
    summary: "Verno won round 12 for MIBR against ENVY on Corrode, VCT 2026 Americas Kickoff.",
    stats: [["ACS", "205"], ["K:D", "1.13"], ["ADR", "134.5"], ["Most kills", "22"]],
  },
  {
    id: 3,
    matchId: "712825", round: 18,
    date: "2026-12-05",
    title: "A clutch on Haven",
    event: "VCT 2026 EMEA Stage 2",
    player: { id: "10307", name: "marteen", team: "Gentle Mates", region: "EMEA", country: "Czechia", role: "Duelist" },
    agent: "Phoenix", map: "Haven", still: "stills/3.jpg",
    clip: { file: "clips/clip-001.mp4", start: 0, end: 15.9, censored: true },
    summary: "marteen won round 18 for Gentle Mates against Team Vitality on Haven, VCT 2026 EMEA Stage 2.",
    stats: [["ACS", "254"], ["K:D", "1.23"], ["ADR", "169.0"], ["Most kills", "33"]],
  },
];
