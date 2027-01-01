// What the first round shows: the agent's full-body art, the map and the event.
// A puzzle names its agent, map and event, and they are looked up here. The art loads from
// valorant-api.com by these ids, which are listed at https://valorant-api.com/v1/agents and /v1/maps.
window.INTEL = {
  eventClue(event) {
    const name = event.replace(/\b(Americas|EMEA|Pacific|China)\b/g, "Regional");
    // Every Esports World Cup has the same logo, a wide one in the middle of an empty square.
    const worldCup = event.startsWith("Esports World Cup")
      && { logo: "https://owcdn.net/img/6814dc624bb4c.png", darkLogo: true, wideLogo: true };
    if (name === event) return { name, ...worldCup, ...this.events[event] };
    return { name, regions: [
      { alt: "Americas", logo: "https://owcdn.net/img/640f5ab71dfbb.png" },
      { alt: "EMEA", logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true },
      { alt: "Pacific", logo: "https://owcdn.net/img/640f5ae002674.png" },
      { alt: "China", logo: "https://owcdn.net/img/65dd97cea9a25.png" },
    ] };
  },
  // Keyed by the puzzle's event. The coordinates are the host city's, written like VALORANT writes a map's.
  // darkLogo is for a black logo, which is turned white so that it shows.
  events: {
    // Every region held its own, so there is no place to show.
    "VCT 2021 Stage 1 Masters": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
    },
    "VCT 2021 Masters Reykjavík": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Reykjavík, Iceland", coordinates: "64°08'N, 21°56'W",
    },
    "VCT 2021 Masters Berlin": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Berlin, Germany", coordinates: "52°31'N, 13°24'E",
    },
    "VCT 2022 Masters Reykjavík": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Reykjavík, Iceland", coordinates: "64°08'N, 21°56'W",
    },
    // Every region held its own, so there is no place to show.
    "VCT 2022 Stage 2 Challengers": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
    },
    "Valorant Champions 2022": {
      logo: "https://owcdn.net/img/63067806d167d.png",
      place: "Istanbul, Turkey", coordinates: "41°01'N, 28°58'E",
    },
    "VCT 2023 LOCK//IN São Paulo": {
      logo: "https://owcdn.net/img/638e35b162881.png",
      place: "São Paulo, Brazil", coordinates: "23°33'S, 46°38'W",
    },
    "VCT 2023 Masters Tokyo": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Tokyo, Japan", coordinates: "35°41'N, 139°42'E",
    },
    "VCT 2023 EMEA League": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
      place: "Berlin, Germany", coordinates: "52°31'N, 13°24'E",
    },
    "VCT 2023 Americas Last Chance Qualifier": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
    },
    "VCT 2023 EMEA Last Chance Qualifier": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
    },
    "VCT 2023 Americas League": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
      place: "Los Angeles, United States", coordinates: "34°03'N, 118°15'W",
    },
    "VCT 2023 Pacific League": {
      logo: "https://owcdn.net/img/640f5ae002674.png",
      place: "Seoul, South Korea", coordinates: "37°34'N, 126°59'E",
    },
    "Valorant Champions 2023": {
      logo: "https://owcdn.net/img/63067806d167d.png",
      place: "Los Angeles, United States", coordinates: "34°03'N, 118°15'W",
    },
    "VCT 2025 Americas Stage 1": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
      place: "Los Angeles, United States", coordinates: "34°03'N, 118°15'W",
    },
    "VCT 2024 Americas Stage 1": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
      place: "Los Angeles, United States", coordinates: "34°03'N, 118°15'W",
    },
    "VCT 2024 Masters Madrid": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Madrid, Spain", coordinates: "40°25'N, 3°42'W",
    },
    "VCT 2024 Masters Shanghai": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Shanghai, China", coordinates: "31°14'N, 121°28'E",
    },
    "VCT 2025 Masters Bangkok": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Bangkok, Thailand", coordinates: "13°45'N, 100°30'E",
    },
    "VCT 2025 Masters Toronto": {
      logo: "https://owcdn.net/img/603bfd7bf3f54.png",
      place: "Toronto, Canada", coordinates: "43°39'N, 79°23'W",
    },
    "VCT 2024 EMEA Stage 1": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
    },
    "VCT 2025 EMEA Stage 1": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
      place: "Berlin, Germany", coordinates: "52°31'N, 13°24'E",
    },
    "VCT 2024 Americas Kickoff": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
      place: "Los Angeles, United States", coordinates: "34°03'N, 118°15'W",
    },
    "VCT 2025 Americas Kickoff": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
      place: "Los Angeles, United States", coordinates: "34°03'N, 118°15'W",
    },
    "VCT 2026 Americas Kickoff": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
      place: "Los Angeles, United States", coordinates: "34°03'N, 118°15'W",
    },
    "VCT 2026 EMEA Kickoff": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
      place: "Berlin, Germany", coordinates: "52°31'N, 13°24'E",
    },
    "VCT 2026 Masters Santiago": {
      logo: "https://owcdn.net/img/692fc18a04f4a.png",
      place: "Santiago, Chile", coordinates: "33°27'S, 70°40'W",
    },
    "VCT 2026 Masters London": {
      logo: "https://owcdn.net/img/692fc18a04f4a.png",
      place: "London, United Kingdom", coordinates: "51°30'N, 0°08'W",
    },
    "Esports World Cup 2026": {
      place: "Paris, France", coordinates: "48°51'N, 2°21'E",
    },
    "Valorant Champions 2025": {
      logo: "https://owcdn.net/img/63067806d167d.png",
      place: "Paris, France", coordinates: "48°51'N, 2°21'E",
    },
    "Valorant Champions 2026": {
      logo: "https://owcdn.net/img/692fc60a022bb.png",
      place: "Shanghai, China", coordinates: "31°14'N, 121°28'E",
    },
    // VLR lists these under the city of their finals, so they leave the place out.
    "VCT 2026 China Kickoff": {
      logo: "https://owcdn.net/img/65dd97cea9a25.png",
    },
    "VCT 2025 China Stage 2": {
      logo: "https://owcdn.net/img/65dd97cea9a25.png",
    },
    "VCT 2025 EMEA Stage 2": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
    },
    "VCT 2025 Americas Stage 2": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
    },
    "VCT 2025 Pacific Kickoff": {
      logo: "https://owcdn.net/img/640f5ae002674.png",
      place: "Seoul, South Korea", coordinates: "37°34'N, 126°59'E",
    },
    "VCT 2026 Pacific Kickoff": {
      logo: "https://owcdn.net/img/640f5ae002674.png",
      place: "Seoul, South Korea", coordinates: "37°34'N, 126°59'E",
    },
    "VCT 2025 Pacific Stage 1": {
      logo: "https://owcdn.net/img/640f5ae002674.png",
    },
    "VCT 2026 Pacific Stage 1": {
      logo: "https://owcdn.net/img/640f5ae002674.png",
    },
    "VCT 2026 Americas Stage 1": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
    },
    "VCT 2026 Americas Stage 2": {
      logo: "https://owcdn.net/img/640f5ab71dfbb.png",
    },
    "VCT 2026 EMEA Stage 1": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
    },
    "VCT 2026 EMEA Stage 2": {
      logo: "https://owcdn.net/img/65ab59620a233.png", darkLogo: true,
    },
    "VCT 2026 Pacific Stage 2": {
      logo: "https://owcdn.net/img/640f5ae002674.png",
    },
    "VCT 2026 China Stage 1": {
      logo: "https://owcdn.net/img/65dd97cea9a25.png",
    },
    "VCT 2026 China Stage 2": {
      logo: "https://owcdn.net/img/65dd97cea9a25.png",
    },
  },
  agents: {
    "Astra": "41fb69c1-4189-7b37-f117-bcaf1e96f1bf",
    "Breach": "5f8d3a7f-467b-97f3-062c-13acf203c006",
    "Brimstone": "9f0d8ba9-4140-b941-57d3-a7ad57c6b417",
    "Chamber": "22697a3d-45bf-8dd7-4fec-84a9e28c69d7",
    "Clove": "1dbf2edd-4729-0984-3115-daa5eed44993",
    "Cypher": "117ed9e3-49f3-6512-3ccf-0cada7e3823b",
    "Deadlock": "cc8b64c8-4b25-4ff9-6e7f-37b4da43d235",
    "Fade": "dade69b4-4f5a-8528-247b-219e5a1facd6",
    "Gekko": "e370fa57-4757-3604-3648-499e1f642d3f",
    "Harbor": "95b78ed7-4637-86d9-7e41-71ba8c293152",
    "Hush": "ddd5a15c-4fbe-42fa-3789-11a55ca5ee04",
    "Iso": "0e38b510-41a8-5780-5e8f-568b2a4f2d6c",
    "Jett": "add6443a-41bd-e414-f6ad-e58d267f4e95",
    "KAY/O": "601dbbe7-43ce-be57-2a40-4abd24953621",
    "Killjoy": "1e58de9c-4950-5125-93e9-a0aee9f98746",
    "Miks": "7c8a4701-4de6-9355-b254-e09bc2a34b72",
    "Neon": "bb2a4828-46eb-8cd1-e765-15848195d751",
    "Omen": "8e253930-4c05-31dd-1b6c-968525494517",
    "Phoenix": "eb93336a-449b-9c1b-0a54-a891f7921d69",
    "Raze": "f94c3b30-42be-e959-889c-5aa313dba261",
    "Reyna": "a3bfb853-43b2-7238-a4f1-ad90e9e46bcc",
    "Sage": "569fdd95-4d10-43ab-ca70-79becc718b46",
    "Skye": "6f2a04ca-43e0-be17-7f36-b3908627744d",
    "Sova": "320b2a48-4d9b-a075-30f1-1f93a9b638fa",
    "Tejo": "b444168c-4e35-8076-db47-ef9bf368f384",
    "Veto": "92eeef5d-43b5-1d4a-8d03-b3927a09034b",
    "Viper": "707eab51-4836-f488-046a-cda6bf494859",
    "Vyse": "efba5359-4016-a1e5-7626-b1ae76895940",
    "Waylay": "df1cb487-4902-002e-5c17-d28e83e78588",
    "Yoru": "7f94d92c-4234-0a36-9646-3a87eb8b5c89",
  },
  maps: {
    "Abyss": "224b0a95-48b9-f703-1bd8-67aca101a61f",
    "Ascent": "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319",
    "Bind": "2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba",
    "Breeze": "2fb9a4fd-47b8-4e7d-a969-74b4046ebd53",
    "Corrode": "1c18ab1f-420d-0d8b-71d0-77ad3c439115",
    "Fracture": "b529448b-4d60-346e-e89e-00a4c527a405",
    "Haven": "2bee0dc9-4ffe-519b-1cbd-7fbe763a6047",
    "Icebox": "e2ad5c54-4114-a870-9641-8ea21279579a",
    "Lotus": "2fe4ed3a-450a-948b-6d6b-e89a78e680a9",
    "Pearl": "fd267378-4d1d-484f-ff52-77821ed10dc2",
    "Split": "d960549e-485c-e861-8d71-aa9d1aed12a2",
    "Summit": "756da597-416b-c0f2-f47b-afbdf28670bc",
    "Sunset": "92584fbe-486a-b1b2-9faa-39b0f486b498",
  },
};
