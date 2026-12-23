// One entry per play. To add one, copy a block and change the details.
// All times are in seconds of the original video.
//
// date     Unique release date (YYYY-MM-DD), at midnight Eastern Time. Use a permanent, unique id.
// event    Same label as the corresponding entry in roster_events.json.
// matchId  Numeric VLR match ID. Together with map, round and player.id it identifies the play.
// round    One-based round on this map, including overtime.
// player   The answer, with the team they were on when they made the play.
// agent    The agent they played and the map, spelled as in intel.js. Both show in the first round,
// map      with the event's logo and place, which are in intel.js too.
// still    The first frame of the clip, shown in the second round. Cover the names in the picture itself.
// clip     { file: "clips/clip-NNN.mp4" }, plus start and end.
//          Add censored: true if every name is already covered in the uploaded video itself.
//          It then needs no blurs.
//          reveal is the same clip without the blurs, shown once the answer is out. The Worker only
//          serves it from the puzzle's date on. Keep it after date in the entry.
// hide     Stretches to black out: [from, to], for when the view is another player's.
// blurs    Names that stay in one place: [left, top, width, height] in percent of the frame.
//          Add two more numbers, from and to, for names that only show for a while.
//          Give every name in a list the same width, so a long name doesn't stand out.
// tags     Name tags that move: a list of [time, left, top, width, height] per appearance.
//          Positions in between are filled in.
// summary  Shown once the game is over.
// stats    For the player card after a win: [label, value] pairs from the event's VLR stats page.
//          Four fit in a row. The headshot and profile link come from the player's id.
// prediction  Optional: the rank we think the puzzle is, shown in the player card's Our predicted difficulty,
//          like prediction: "Gold". Iron (easiest), Bronze, Silver, Gold, Platinum, Diamond,
//          Ascendant, Immortal or Radiant (hardest). Without one, it's worked out from popularity.js.

// The archive lists every day back to this one. Days without a puzzle are greyed out.
window.FIRST_DAY = "2026-12-13";

window.PUZZLES = [
  {
    id: 128,
    matchId: "644660", round: 20,
    date: "2026-12-27",
    title: "An ace on Split",
    event: "VCT 2026 Pacific Stage 1",
    player: { id: "4056", name: "Sylvan", team: "Team Secret", region: "Pacific", country: "South Korea", role: "Controller" },
    agent: "Astra", map: "Split", still: "stills/128.jpg",
    prediction: "Diamond",
    clip: { file: "clips/batch 2/clip-128.mp4", reveal: "clips/batch 2/clip-128-unblurred.mp4", start: 0, end: 19.4, censored: true },
    summary: "Sylvan won round 20 for Team Secret against Global Esports on Split, VCT 2026 Pacific Stage 1.",
    stats: [["ACS", "210"], ["K:D", "1.07"], ["ADR", "135.9"], ["Most kills", "23"]],
  },
  {
    id: 127,
    matchId: "449011", round: 18,
    date: "2026-12-26",
    title: "An ace on Abyss",
    event: "VCT 2025 Masters Bangkok",
    player: { id: "3993", name: "jawgemo", team: "G2 Esports", region: "Americas", country: "Cambodia", role: "Duelist" },
    agent: "Yoru", map: "Abyss", still: "stills/127.jpg",
    prediction: "Iron",
    clip: { file: "clips/batch 2/clip-127.mp4", reveal: "clips/batch 2/clip-127-unblurred.mp4", start: 0, end: 23.3, censored: true },
    summary: "jawgemo won round 18 for G2 Esports against T1 on Abyss, VCT 2025 Masters Bangkok.",
    stats: [["ACS", "220"], ["K:D", "1.06"], ["ADR", "142.9"], ["Most kills", "29"]],
  },
  {
    id: 11,
    matchId: "670469", round: 15,
    date: "2026-12-25",
    title: "A clutch on Split",
    event: "VCT 2026 Masters London",
    player: { id: "7378", name: "Jinggg", team: "Paper Rex", region: "Pacific", country: "Singapore", role: "Duelist" },
    agent: "Raze", map: "Split", still: "stills/11.jpg",
    prediction: "Gold",
    clip: { file: "clips/clip-009.mp4", reveal: "clips/batch 1/clip-009-unblurred.mp4", start: 0, end: 19.2, censored: true },
    summary: "Jinggg won round 15 for Paper Rex against Team Vitality on Split, VCT 2026 Masters London.",
    stats: [["ACS", "226"], ["K:D", "1.19"], ["ADR", "153.8"], ["Most kills", "30"]],
  },
  {
    id: 90,
    matchId: "701037", round: 18,
    date: "2026-12-24",
    title: "A clutch on Breeze",
    event: "VCT 2026 China Stage 2",
    player: { id: "4720", name: "Haodong", team: "Wuxi Titan Esports Club", region: "China", country: "China", role: "Controller" },
    agent: "Omen", map: "Breeze", still: "stills/90.jpg",
    prediction: "Radiant",
    clip: { file: "clips/clip-090.mp4", reveal: "clips/batch 2/clip-090-unblurred.mp4", start: 0, end: 19.5, censored: true },
    summary: "Haodong won round 18 for Wuxi Titan Esports Club against Xi Lai Gaming on Breeze, VCT 2026 China Stage 2.",
    stats: [["ACS", "177"], ["K:D", "0.95"], ["ADR", "113.8"], ["Most kills", "27"]],
  },
  {
    id: 123,
    matchId: "314623", round: 4,
    date: "2026-12-23",
    title: "A clutch on Breeze",
    event: "VCT 2024 Americas Stage 1",
    player: { id: "8447", name: "Less", team: "LOUD", region: "Americas", country: "Brazil", role: "Sentinel" },
    agent: "Cypher", map: "Breeze", still: "stills/123.jpg",
    prediction: "Ascendant",
    clip: { file: "clips/batch 2/clip-123.mp4", reveal: "clips/batch 2/clip-123-unblurred.mp4", start: 0, end: 12.9, censored: true },
    summary: "Less won round 4 for LOUD against NRG on Breeze, VCT 2024 Americas Stage 1.",
    stats: [["ACS", "208"], ["K:D", "1.16"], ["ADR", "140.3"], ["Most kills", "25"]],
  },
  {
    id: 126,
    matchId: "666492", round: 7,
    date: "2026-12-22",
    title: "Four kills on Split",
    event: "VCT 2026 Pacific Stage 1",
    player: { id: "25255", name: "primmie", team: "FULL SENSE", region: "Pacific", country: "Thailand", role: "Duelist" },
    agent: "Jett", map: "Split", still: "stills/126.jpg",
    prediction: "Iron",
    clip: { file: "clips/batch 2/clip-126.mp4", reveal: "clips/batch 2/clip-126-unblurred.mp4", start: 0, end: 12.2, censored: true },
    summary: "primmie got four kills in round 7 for FULL SENSE against Global Esports on Split, VCT 2026 Pacific Stage 1.",
    stats: [["ACS", "265"], ["K:D", "1.31"], ["ADR", "166.7"], ["Most kills", "25"]],
  },
  {
    id: 114,
    matchId: "220451", round: 16,
    date: "2026-12-21",
    title: "Four kills on Haven",
    event: "VCT 2023 Masters Tokyo",
    player: { id: "457", name: "nAts", team: "Team Liquid", region: "EMEA", country: "Russia", role: "Sentinel" },
    agent: "Killjoy", map: "Haven", still: "stills/114.jpg",
    prediction: "Silver",
    clip: { file: "clips/batch 2/clip-114.mp4", reveal: "clips/batch 2/clip-114-unblurred.mp4", start: 0, end: 20, censored: true },
    summary: "nAts got four kills in round 16 for Team Liquid against NRG on Haven, VCT 2023 Masters Tokyo.",
    stats: [["ACS", "215"], ["K:D", "1.08"], ["ADR", "139.6"], ["Most kills", "26"]],
  },
  {
    id: 12,
    matchId: "754735", round: 12,
    date: "2026-12-20",
    title: "A clutch on Summit",
    event: "Valorant Champions 2026",
    player: { id: "29242", name: "erde", team: "LOUD", region: "Americas", country: "Chile", role: "Sentinel" },
    agent: "Sage", map: "Summit", still: "stills/12.jpg",
    prediction: "Silver",
    clip: { file: "clips/clip-010.mp4", reveal: "clips/batch 1/clip-010-unblurred.mp4", start: 0, end: 25.6, censored: true },
    summary: "erde won round 12 for LOUD against NRG on Summit, Valorant Champions 2026.",
    stats: [["ACS", "224"], ["K:D", "1.28"], ["ADR", "149.7"], ["Most kills", "26"]],
  },
  {
    id: 3,
    matchId: "712825", round: 18,
    date: "2026-12-19",
    title: "A clutch on Haven",
    event: "VCT 2026 EMEA Stage 2",
    player: { id: "10307", name: "marteen", team: "Gentle Mates", region: "EMEA", country: "Czechia", role: "Duelist" },
    agent: "Phoenix", map: "Haven", still: "stills/3.jpg",
    prediction: "Silver",
    clip: { file: "clips/clip-001.mp4", reveal: "clips/batch 1/clip-001-unblurred.mp4", start: 0, end: 15.9, censored: true },
    summary: "marteen won round 18 for Gentle Mates against Team Vitality on Haven, VCT 2026 EMEA Stage 2.",
    stats: [["ACS", "254"], ["K:D", "1.23"], ["ADR", "169.0"], ["Most kills", "33"]],
  },
  {
    id: 73,
    matchId: "729757", round: 9,
    date: "2026-12-18",
    title: "An ace on Ascent",
    event: "VCT 2026 Americas Stage 2",
    player: { id: "939", name: "mwzera", team: "KRÜ Esports", region: "Americas", country: "Brazil", role: "Initiator" },
    agent: "Sova", map: "Ascent", still: "stills/73.jpg",
    prediction: "Immortal",
    clip: { file: "clips/clip-073.mp4", reveal: "clips/batch 1/clip-073-unblurred.mp4", start: 0, end: 17.1, censored: true },
    summary: "mwzera won round 9 for KRÜ Esports against Sentinels on Ascent, VCT 2026 Americas Stage 2.",
    stats: [["ACS", "200"], ["K:D", "0.99"], ["ADR", "131.6"], ["Most kills", "23"]],
  },
  {
    id: 79,
    matchId: "729664", round: 19,
    date: "2026-12-17",
    title: "A clutch on Ascent",
    event: "VCT 2026 EMEA Stage 2",
    player: { id: "34684", name: "westside", team: "GIANTX", region: "EMEA", country: "Poland", role: "Sentinel" },
    agent: "Cypher", map: "Ascent", still: "stills/79.jpg",
    prediction: "Immortal",
    clip: { file: "clips/clip-079.mp4", reveal: "clips/batch 2/clip-079-unblurred.mp4", start: 0, end: 12.2, censored: true },
    summary: "westside won round 19 for GIANTX against Eintracht Frankfurt on Ascent, VCT 2026 EMEA Stage 2.",
    stats: [["ACS", "198"], ["K:D", "1.00"], ["ADR", "128.3"], ["Most kills", "24"]],
  },
  {
    id: 118,
    matchId: "213194", round: 23,
    date: "2026-12-16",
    title: "An ace on Ascent",
    event: "VCT 2023 EMEA League",
    player: { id: "312", name: "Sayf", team: "Team Liquid", region: "EMEA", country: "Sweden", role: "Duelist" },
    agent: "Jett", map: "Ascent", still: "stills/118.jpg",
    prediction: "Platinum",
    clip: { file: "clips/batch 2/clip-118.mp4", reveal: "clips/batch 2/clip-118-unblurred.mp4", start: 0, end: 12.9, censored: true },
    summary: "Sayf won round 23 for Team Liquid against Team Vitality on Ascent, VCT 2023 EMEA League.",
    stats: [["ACS", "246"], ["K:D", "1.35"], ["ADR", "157.2"], ["Most kills", "29"]],
  },
  {
    id: 41,
    matchId: "706755", round: 7,
    date: "2026-12-15",
    title: "A clutch on Lotus",
    event: "Esports World Cup 2026",
    player: { id: "40935", name: "lovers rock", team: "BBL Esports", region: "EMEA", country: "Turkey", role: "Duelist" },
    agent: "Neon", map: "Lotus", still: "stills/41.jpg",
    prediction: "Diamond",
    clip: { file: "clips/clip-041.mp4", reveal: "clips/batch 1/clip-041-unblurred.mp4", start: 0, end: 18.1, censored: true },
    summary: "lovers rock won round 7 for BBL Esports against EDward Gaming on Lotus, Esports World Cup 2026.",
    stats: [["ACS", "199"], ["K:D", "1.03"], ["ADR", "127.9"], ["Most kills", "25"]],
  },
  {
    id: 129,
    matchId: "527576", round: 18,
    date: "2026-12-14",
    title: "Four kills on Lotus",
    event: "VCT 2025 China Stage 2",
    player: { id: "3520", name: "ZmjjKK", team: "EDward Gaming", region: "China", country: "China", role: "Duelist" },
    agent: "Raze", map: "Lotus", still: "stills/129.jpg",
    prediction: "Platinum",
    clip: { file: "clips/clip-129.mp4", reveal: "clips/clip-129-unblurred.mp4", start: 0, end: 6.6, censored: true },
    summary: "ZmjjKK won round 18 for EDward Gaming against Dragon Ranger Gaming on Lotus, VCT 2025 China Stage 2.",
    stats: [["ACS", "238"], ["K:D", "1.12"], ["ADR", "151.2"], ["Most kills", "31"]],
  },
  {
    id: 109,
    matchId: "34964", round: 24,
    date: "2026-12-13",
    title: "A clutch on Icebox",
    event: "VCT 2021 Masters Berlin",
    player: { id: "57", name: "Hiko", team: "100 Thieves", region: "Americas", country: "United States", role: "Initiator" },
    agent: "Sova", map: "Icebox", still: "stills/109.jpg",
    prediction: "Silver",
    clip: { file: "clips/batch 2/clip-109.mp4", reveal: "clips/batch 2/clip-109-unblurred.mp4", start: 11.2, end: 30.8, censored: true },
    summary: "Hiko won round 24 for 100 Thieves against Gambit Esports on Icebox, VCT 2021 Masters Berlin.",
    stats: [["ACS", "188"], ["K:D", "1.03"], ["ADR", "131.4"], ["Most kills", "19"]],
  },
];
