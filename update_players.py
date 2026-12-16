"""Builds data/players.js from VLR.gg event stats pages.

To refresh the guess list, change SEASON and EVENTS, then run:
    python3 tools/update_players.py
"""
import html
import json
import re
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEASON = "VCT 2025 Stage 1"
EVENTS = [
    ("Americas", "https://www.vlr.gg/event/stats/2347/vct-2025-americas-stage-1"),
    ("EMEA", "https://www.vlr.gg/event/stats/2380/vct-2025-emea-stage-1"),
    ("Pacific", "https://www.vlr.gg/event/stats/2379/vct-2025-pacific-stage-1"),
    ("China", "https://www.vlr.gg/event/stats/2359/vct-2025-china-stage-1"),
]

TEAMS = {
    "100T": "100 Thieves", "2G": "2GAME Esports", "2GAME": "2GAME Esports", "C9": "Cloud9",
    "EG": "Evil Geniuses", "FUR": "FURIA", "G2": "G2 Esports", "KRÜ": "KRÜ Esports",
    "LEV": "LEVIATÁN", "LOUD": "LOUD", "MIBR": "MIBR", "NRG": "NRG", "SEN": "Sentinels",
    "APK": "Apeks", "BBL": "BBL Esports", "FNC": "FNATIC", "FUT": "FUT Esports",
    "M8": "Gentle Mates", "GX": "GIANTX", "KC": "Karmine Corp", "KOI": "Movistar KOI",
    "MKOI": "Movistar KOI", "NAVI": "Natus Vincere", "TH": "Team Heretics",
    "TL": "Team Liquid", "VIT": "Team Vitality",
    "BME": "BOOM Esports", "DFM": "DetonatioN FocusMe", "DRX": "DRX", "KRX": "DRX", "GEN": "Gen.G",
    "GE": "Global Esports", "NS": "Nongshim RedForce", "PRX": "Paper Rex",
    "RRQ": "Rex Regum Qeon", "T1": "T1", "TLN": "TALON", "TS": "Team Secret",
    "ZETA": "ZETA DIVISION",
    "AG": "All Gamers", "BLG": "Bilibili Gaming", "DRG": "Dragon Ranger Gaming",
    "EDG": "EDward Gaming", "FPX": "FunPlus Phoenix", "JDG": "JDG Esports",
    "NOVA": "Nova Esports", "TEC": "Titan Esports Club", "TE": "Trace Esports",
    "TYL": "TYLOO", "WOL": "Wolves Esports", "XLG": "Xi Lai Gaming",
}

COUNTRIES = {
    "ae": "United Arab Emirates", "am": "Armenia", "ar": "Argentina", "at": "Austria",
    "au": "Australia", "az": "Azerbaijan", "ba": "Bosnia and Herzegovina", "be": "Belgium",
    "bg": "Bulgaria", "br": "Brazil", "by": "Belarus", "ca": "Canada", "ch": "Switzerland",
    "cl": "Chile", "cn": "China", "co": "Colombia", "cz": "Czechia", "de": "Germany",
    "dk": "Denmark", "do": "Dominican Republic", "dz": "Algeria", "ee": "Estonia",
    "eg": "Egypt", "en": "United Kingdom", "es": "Spain", "fi": "Finland", "fr": "France",
    "gb": "United Kingdom", "ge": "Georgia", "gr": "Greece", "hk": "Hong Kong",
    "hr": "Croatia", "hu": "Hungary", "id": "Indonesia", "ie": "Ireland", "il": "Israel",
    "in": "India", "is": "Iceland", "it": "Italy", "jo": "Jordan", "jp": "Japan",
    "kh": "Cambodia", "kr": "South Korea", "kw": "Kuwait", "kz": "Kazakhstan",
    "lb": "Lebanon", "lt": "Lithuania", "lv": "Latvia", "ma": "Morocco", "mk": "North Macedonia",
    "mn": "Mongolia", "mo": "Macau", "mx": "Mexico", "my": "Malaysia", "nl": "Netherlands",
    "no": "Norway", "nz": "New Zealand", "pe": "Peru", "ph": "Philippines", "pk": "Pakistan",
    "pl": "Poland", "pt": "Portugal", "ro": "Romania", "rs": "Serbia", "ru": "Russia",
    "sa": "Saudi Arabia", "se": "Sweden", "sg": "Singapore", "si": "Slovenia",
    "sk": "Slovakia", "th": "Thailand", "tn": "Tunisia", "tr": "Turkey", "tw": "Taiwan",
    "ua": "Ukraine", "uk": "United Kingdom", "un": "Not listed", "us": "United States", "uy": "Uruguay",
    "uz": "Uzbekistan", "ve": "Venezuela", "vn": "Vietnam", "za": "South Africa",
}

# Players whose VLR.gg flag differs from how they are usually described.
COUNTRY_FIXES = {"florescent": "Canada"}

ROLES = {
    agent: role
    for role, agents in {
        "Duelist": "jett raze reyna phoenix yoru neon iso waylay",
        "Initiator": "sova breach skye kayo fade gekko tejo",
        "Controller": "brimstone viper omen astra harbor clove",
        "Sentinel": "killjoy cypher sage chamber deadlock vyse veto",
    }.items()
    for agent in agents.split()
}


def fetch(url):
    page = subprocess.run(
        ["curl", "-sSL", "--fail", "--max-time", "30", url],
        capture_output=True, encoding="utf-8", errors="replace",
    )
    if page.returncode:
        sys.exit(f"Could not read {url}: {page.stderr.strip()}")
    return page.stdout


def first(pattern, text):
    found = re.search(pattern, text, re.S)
    return html.unescape(found.group(1)).strip() if found else ""


players, unknown = [], Counter()
for region, url in EVENTS:
    page = fetch(url)
    before = len(players)
    for row in page.split("<tr")[1:]:
        name = first(r'class="st-pl-name[^"]*"[^>]*>([^<]+)<', row)
        if "mod-player" not in row or not name:
            continue
        tag = first(r'class="st-pl-country"[^>]*>([^<]+)<', row)
        flag = first(r"flag mod-([a-z]+)", row)
        agents = re.findall(r"/agents/([a-z0-9-]+)\.png", row)
        main = agents[0] if agents else ""
        for kind, value, known in (("team", tag, TEAMS), ("flag", flag, COUNTRIES), ("agent", main, ROLES)):
            if value not in known:
                unknown[f"{kind} {value or '(none)'}"] += 1
        players.append({
            "name": name,
            "team": TEAMS.get(tag, tag),
            "region": region,
            "country": COUNTRY_FIXES.get(name, COUNTRIES.get(flag, "Unknown")),
            "role": ROLES.get(main, "Unknown"),
        })
    print(f"{region}: {len(players) - before} players from \"{first(r'<title>(.*?)</title>', page)}\"")
    if len(players) == before:
        at = page.find("mod-player")
        sys.exit(f"No players found. Page sample:\n{page[at:at + 900] if at >= 0 else page[:900]}")
    time.sleep(1)

players.sort(key=lambda p: p["name"].lower())
rows = ",\n".join("  " + json.dumps(p, ensure_ascii=False) for p in players)
(ROOT / "data").mkdir(exist_ok=True)
(ROOT / "data" / "players.js").write_text(
    "// Built by tools/update_players.py from VLR.gg. Run that script to refresh it.\n"
    f"window.PLAYERS_AS_OF = {json.dumps(SEASON)};\n"
    f"window.PLAYERS = [\n{rows}\n];\n",
    encoding="utf-8",
)

print(f"Saved {len(players)} players on {len({p['team'] for p in players})} teams.")
print("Not recognised:", dict(unknown) or "nothing")
