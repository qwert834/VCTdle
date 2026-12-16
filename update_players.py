"""Build players.js from VLR stats. List events in roster_events.json oldest first.

Use the puzzle's exact event label, a region, and either a VLR stats URL ("url")
or a saved stats page ("file", relative to the config). For international events
use "regions" to map team tags to regions. "teams" overrides team names by tag.
"""
import argparse
import html
import json
import re
import subprocess
import time
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent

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
        "Duelist": "jett raze reyna phoenix yoru neon iso waylay hush",
        "Initiator": "sova breach skye kayo fade gekko tejo",
        "Controller": "brimstone viper omen astra harbor clove miks",
        "Sentinel": "killjoy cypher sage chamber deadlock vyse veto",
    }.items()
    for agent in agents.split()
}


def fetch(url):
    if not re.match(r"https://(?:www\.)?vlr\.gg/event/stats/\d+", url):
        raise ValueError(f"Expected a VLR event stats URL, got {url}")
    page = subprocess.run(
        ["curl", "-sSL", "--fail", "--max-time", "30", url],
        capture_output=True, encoding="utf-8", errors="replace",
    )
    if page.returncode:
        raise ValueError(f"Could not read {url}: {page.stderr.strip()}")
    return page.stdout


def first(pattern, text):
    found = re.search(pattern, text, re.S)
    return html.unescape(found.group(1)).strip() if found else ""


def appearances(page, event, unknown):
    teams = {**TEAMS, **event.get("teams", {})}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", page, re.S):
        if "mod-player" not in row or "<td" not in row:
            continue
        name = first(r'class="st-pl-name[^"]*"[^>]*>([^<]+)<', row)
        profile = first(r'href="(?:https://(?:www\.)?vlr\.gg)?/player/(\d+)\b', row)
        tag = first(r'class="st-pl-country"[^>]*>([^<]+)<', row)
        if not (name and profile and tag):
            raise ValueError(f"{event['event']}: missing player name, VLR ID or team for {name!r}")
        region = event.get("regions", {}).get(tag, event.get("region"))
        if not region:
            raise ValueError(f"{event['event']}: no region for {tag}")
        flag = first(r"flag mod-([a-z]+)", row)
        agents = re.findall(r"/agents/([a-z0-9-]+)\.png", row)
        if tag not in teams:
            unknown[f"team {tag}"] += 1
        if flag not in COUNTRIES:
            unknown[f"flag {flag or '(none)'}"] += 1
        for agent in set(agents or ["(none)"]) - ROLES.keys():
            unknown[f"agent {agent}"] += 1
        yield profile, name, {
            "event": event["event"],
            "team": teams.get(tag, tag),
            "region": region,
            "country": COUNTRY_FIXES.get(name, COUNTRIES.get(flag, "Unknown")),
            "roles": list(dict.fromkeys(ROLES[a] for a in agents if a in ROLES)),
        }


def build_roster(config_path):
    config = json.loads(config_path.read_text(encoding="utf-8-sig"))
    if not config.get("events") or not config.get("asOf"):
        raise ValueError("The roster config requires asOf and at least one event")
    players, unknown = {}, Counter()
    fetched = False
    for event in config["events"]:
        if not event.get("event") or bool(event.get("file")) == bool(event.get("url")):
            raise ValueError("Each event requires an event label and either file or url")
        if event.get("file"):
            page = (config_path.parent / event["file"]).read_text(encoding="utf-8")
        else:
            if fetched:
                time.sleep(1)
            page = fetch(event["url"])
            fetched = True
        rows = list(appearances(page, event, unknown))
        if not rows:
            raise ValueError(f"No player rows for {event['event']}. Check the source page.")
        for profile, name, record in rows:
            player = players.setdefault(profile, {"id": profile, "name": name, "history": []})
            if name != player["name"]:
                names = [*player.get("aliases", []), player["name"]]
                player["aliases"] = [alias for alias in names if alias != name]
                player["name"] = name
            history = player["history"]
            previous = next((h for h in history if h["event"] == record["event"]
                             and h["team"] == record["team"]), None)
            if previous:
                record["roles"] = list(dict.fromkeys(previous["roles"] + record["roles"]))
                history.remove(previous)
            history.append(record)
            # The latest appearance also supplies the legacy single-event fields.
            player.update({key: record[key] for key in ("team", "region", "country")})
            player["role"] = record["roles"][0] if record["roles"] else "Unknown"
    return config["asOf"], sorted(players.values(), key=lambda p: p["name"].casefold()), unknown


def write_roster(config_path, output):
    as_of, players, unknown = build_roster(config_path)
    rows = ",\n".join("  " + json.dumps(p, ensure_ascii=False) for p in players)
    output.write_text(
        "// VLR.gg roster snapshot. Run python update_players.py to rebuild from roster_events.json.\n"
        f"window.PLAYERS_AS_OF = {json.dumps(as_of)};\n"
        f"window.PLAYERS = [\n{rows}\n];\n",
        encoding="utf-8",
    )
    print(f"Saved {len(players)} players to {output}")
    if unknown:
        print("Not recognised:", dict(unknown))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT / "roster_events.json")
    parser.add_argument("--output", type=Path, default=ROOT / "players.js")
    args = parser.parse_args()
    try:
        write_roster(args.config, args.output)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
