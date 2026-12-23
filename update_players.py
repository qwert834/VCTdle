"""Build players.js from VLR.gg. roster_events.json lists VCT events, oldest first.

Each event has
  event    the label used in puzzles.js
  url      its stats page on VLR.gg
  region   Americas, EMEA, Pacific or China. Leave it out for international events,
           where a team counts for the region it played in that year.
  regions  {team: region}, for teams that differ from the rest of the event
  stages   the stages that count, when the page also covers qualifiers. Showmatches never count.
Next to the events, "teams" gives a VLR team id the name to use. It joins teams that are one
organisation and settles names. All other teams go by the name at their latest event.
The optional partners section lists VLR team IDs by region. Their current players and
substitutes count immediately, even before the season's first match.

To add an event, put it at the end of the list and run this script. Pages of finished events
are kept in .vlr-cache, and photos already in players.js are reused, so only new events and
new players are read from VLR.gg. The first run reads everything, which takes about an hour.
It can be stopped and started again.
"""
import argparse
import datetime
import gzip
import html
import json
import re
import subprocess
import time
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parent
VLR = "https://www.vlr.gg"
REGIONS = ("Americas", "EMEA", "Pacific", "China")
MAIN_ROLE = 0.25  # share of a player's maps that makes a role one of their main ones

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
    "md": "Moldova", "mn": "Mongolia", "mo": "Macau", "mx": "Mexico", "my": "Malaysia", "nl": "Netherlands",
    "no": "Norway", "nz": "New Zealand", "pe": "Peru", "ph": "Philippines", "pk": "Pakistan",
    "pl": "Poland", "pt": "Portugal", "ro": "Romania", "rs": "Serbia", "ru": "Russia",
    "sa": "Saudi Arabia", "se": "Sweden", "sg": "Singapore", "si": "Slovenia",
    "sk": "Slovakia", "th": "Thailand", "tn": "Tunisia", "tr": "Turkey", "tw": "Taiwan",
    "ua": "Ukraine", "uk": "United Kingdom", "un": "Not listed", "us": "United States", "uy": "Uruguay",
    "uz": "Uzbekistan", "ve": "Venezuela", "vn": "Vietnam", "za": "South Africa",
}

# Players whose VLR.gg flag differs from how they are usually described, by VLR id.
COUNTRY_FIXES = {"17976": "Canada"}  # florescent

# Names players also go by that VLR.gg's stats don't show, by VLR id. Search finds these too.
ALIASES = {"817": ["FNS"], "3520": ["kangkang"]}

ROLES = ("Duelist", "Initiator", "Controller", "Sentinel")


class Site:
    """Reads VLR.gg one page at a time, and keeps the pages that can no longer change."""

    def __init__(self, cache=None, pause=1):
        self.cache, self.pause = cache, pause

    def get(self, path, keep=True):
        """keep is True, False, or a function that looks at the page and decides."""
        saved = self.cache and self.cache / (re.sub(r"[^\w-]+", "_", path).strip("_") + ".html.gz")
        if saved and saved.exists():
            return gzip.decompress(saved.read_bytes()).decode("utf-8")
        page = self.fetch(VLR + path)
        if saved and (keep(page) if callable(keep) else keep):
            if not self.cache.exists():
                self.cache.mkdir(parents=True)
                (self.cache / ".gitignore").write_text("*\n", encoding="utf-8")
            part = saved.with_suffix(".part")
            part.write_bytes(gzip.compress(page.encode("utf-8")))
            part.replace(saved)
        return page

    def fetch(self, url):
        for wait in (0, 10, 30, 90):
            time.sleep(max(self.pause, wait))
            reply = subprocess.run(
                ["curl", "-sSL", "--compressed", "--max-redirs", "5", "--max-time", "60",
                 "--write-out", "\n%{http_code}", url],
                capture_output=True, encoding="utf-8", errors="replace",
            )
            page, _, status = reply.stdout.rpartition("\n")
            if status == "200" and page:
                return page
            if status == "404":
                break
        raise ValueError(f"Could not read {url}: {reply.stderr.strip() or 'status ' + status}")


def first(pattern, text):
    found = re.search(pattern, text, re.S)
    return html.unescape(found.group(1)).strip() if found else ""


def slug(name):
    return re.sub(r"\W+", "-", name.lower()).strip("-")


def dates(page):
    """First and last day of an event, from "Aug 31 – Sep 19, 2022" and its shorter forms."""
    text = re.sub(r"<[^>]+>", "", first(r"Dates\s*</div>\s*<div class=\"value\"[^>]*>(.*?)</div>", page))
    days = re.findall(r"(?:([A-Z][a-z]{2}) )?(\d{1,2})\b(?!\d)", text)
    years = re.findall(r"\b\d{4}\b", text)
    if not days or not years:
        raise ValueError(f"Cannot read the event dates {text.strip()!r}")
    months = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
    (month, day), (last_month, last_day) = days[0], days[-1]
    start = datetime.date(int(years[0]), months.index(month) + 1, int(day))
    end = datetime.date(int(years[-1]), months.index(last_month or month) + 1, int(last_day))
    return start, end


def is_over(page):
    return dates(page)[1] < datetime.date.today() - datetime.timedelta(days=2)


def stage_ids(page):
    """{name: id} for the stages that can be chosen on a stats page."""
    return {html.unescape(name).strip(): number for number, name in
            re.findall(r'name="stage\[\]" value="(\d+)" data-n="([^"]*)"', page)}


def rosters(page):
    """{team id: (name, player ids)} for the participating teams on an event page."""
    teams = {}
    for card in re.split(r'<div class="wf-card event-team"', page)[1:]:
        found = re.search(r'event-team-name" href="/team/(\d+)/[^"]*">(.*?)</a>', card, re.S)
        if found:
            name = " ".join(html.unescape(found.group(2)).split())
            teams[found.group(1)] = (name, set(re.findall(r'href="/player/(\d+)/', card)))
    return teams


def table(site, path, query, keep):
    """All rows of a stats table. VLR.gg spreads long ones over several pages."""
    number = 1
    while True:
        page = site.get(f"{path}?{urlencode(query + [('page', number)] * (number > 1))}".rstrip("?"), keep)
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", page, re.S):
            if "mod-player" not in row or "<td" not in row:
                continue
            yield {
                "id": first(r'href="(?:https://(?:www\.)?vlr\.gg)?/player/(\d+)\b', row),
                "name": first(r'class="st-pl-name[^"]*"[^>]*>([^<]+)<', row),
                "tag": first(r'class="st-pl-country"[^>]*>([^<]+)<', row),
                "flag": first(r"flag mod-([a-z]+)", row),
                "maps": int(first(r'data-col="maps"[^>]*>\s*(\d+)', row) or 0),
            }
        number += 1
        if not re.search(rf"[?&;]page={number}\b", page):
            return


# Some VCT China stage pages list the teams without linking the players.
# These stats tags and VLR team IDs are from the China Kickoff rosters.
CHINA_TAGS = {
    "AG": "1119", "BLG": "12010", "DRG": "11981", "EDG": "1120",
    "FPX": "11328", "JDG": "13576", "NOVA": "12064", "TE": "12685",
    "TEC": "14137", "TYL": "731", "WOL": "13790", "XLG": "13581",
    "AT": "20603", "KBG": "12784",
}


def find_teams(players, teams, event):
    """Which team each player of an event was on.

    The stats table only has tags. The rosters on the event page show whose tag it is, also
    for the substitutes they leave out.
    """
    listed = defaultdict(list)
    for team, (_, roster) in teams.items():
        for player in roster:
            listed[player].append(team)
    tags = defaultdict(Counter)
    for player in players:
        tags[player["tag"]].update(listed[player["id"]])
    found = {}
    for player in players:
        own = [team for team in listed[player["id"]] if team in tags[player["tag"]]]
        votes = tags[player["tag"]].most_common(2)
        if not votes and event.get("region") == "China":
            team = CHINA_TAGS.get(player["tag"])
            if team in teams:
                found[player["id"]] = team
                continue
        if not votes or (len(votes) == 2 and votes[0][1] == votes[1][1] and len(own) != 1):
            raise ValueError(f"{event['event']}: cannot tell which team {player['name']} "
                             f"({player['tag'] or 'no tag'}) played for")
        found[player["id"]] = votes[0][0]
    return found


def read_event(site, event):
    """The players of one event, with their team and the maps they played in each role."""
    number = first(r"^https://(?:www\.)?vlr\.gg/event/(?:stats/)?(\d+)\b", event.get("url", ""))
    if not event.get("event") or not number:
        raise ValueError(f"Each event needs a label and a VLR event URL: {event}")
    front = site.get(f"/event/{number}/", is_over)
    keep = is_over(front)
    path = f"/event/stats/{number}/"
    stages = stage_ids(site.get(path, keep))
    wanted = event.get("stages") or [name for name in stages if "showmatch" not in name.lower()]
    if not wanted or set(wanted) - stages.keys():
        raise ValueError(f"{event['event']}: VLR lists the stages {list(stages)}")
    query = [("stage[]", stages[name]) for name in wanted] if len(wanted) < len(stages) else []

    players = list(table(site, path, query, keep))
    if not players or not all(p["id"] and p["name"] for p in players):
        raise ValueError(f"{event['event']}: no players, or players without a name or VLR id")
    roles = defaultdict(Counter)
    for role in ROLES:
        for player in table(site, path, [("role[]", role.lower())] + query, keep):
            roles[player["id"]][role] += player["maps"]

    # Every stage has its own tab, with the teams that reached it.
    teams = {}
    tabs = re.findall(r'<a href="(/event/\d+/[\w-]+/([\w-]+))" class="wf-subnav-item([^"]*)"', front)
    for href, name, state in tabs:
        if name in map(slug, wanted):
            page = front if "mod-active" in state else site.get(href, keep)
            for team, (title, roster) in rosters(page).items():
                teams.setdefault(team, (title, set()))[1].update(roster)
    own = find_teams(players, teams, event)
    for player in players:
        team = own[player["id"]]
        player.update(team=team, team_name=teams[team][0], roles=roles[player["id"]])
    return dates(front)[1].year, players


def home_region(event, year, player, played):
    fixed = event.get("regions", {}).get(player["team_name"], event.get("region"))
    regions = {fixed} if fixed else played[player["team"], year]
    if len(regions) != 1 or not regions <= set(REGIONS):
        raise ValueError(f"{event['event']}: which region is {player['team_name']} from? "
                         f"Found {sorted(regions) or 'none'}. Add it to \"regions\"")
    return next(iter(regions))


def tier_one_rows(seasons):
    """International appearances and league members in that season only."""
    # Guests from Challengers can play Stage 2 without joining the league.
    members = {(year, event["region"], row["team"])
               for event, year, rows in seasons
               if year >= 2023 and event.get("region")
               and event["event"].endswith((" League", " Kickoff", " Stage 1"))
               for row in rows}
    for event, year, rows in seasons:
        for row in rows:
            if not event.get("region") or (year, event["region"], row["team"]) in members:
                yield event, year, row


def tier_one_teams(seasons, team_names):
    history = defaultdict(list)
    for _, _, row in tier_one_rows(seasons):
        teams = history[row["id"]]
        name = team_names[row["team"]]
        if name in teams:
            teams.remove(name)
        teams.append(name)
    return history


def main_regions(regions, tier_one):
    """Every region played in, but Pacific and China only with a Tier 1 team there.

    Chinese teams and players had to enter Pacific events before China had its own league.
    """
    return [region for region in dict.fromkeys(regions)
            if region not in ("Pacific", "China") or not tier_one or region in tier_one]


def build_roster(config, site, known=(), *, team_tags=None):
    """known is the previous list of players. Their photos and earlier names are kept."""
    if not config.get("events"):
        raise ValueError("The roster config has no events")
    seasons, played, team_names = [], defaultdict(set), {}
    for event in config["events"]:
        year, rows = read_event(site, event)
        print(f"{event['event']}: {len(rows)} players")
        seasons.append((event, year, rows))
        for row in rows:
            team_names[row["team"]] = row["team_name"]
            if event.get("region"):
                played[row["team"], year].add(home_region(event, year, row, played))
    team_names.update(config.get("teams", {}))
    for partners in config.get("partners", {}).get("teams", {}).values():
        team_names.update(partners)
    # Keep the VLR stats tag with its canonical team, even after players transfer.
    if team_tags is not None:
        for _, _, rows in seasons:
            for row in rows:
                if row["tag"]:
                    team_tags[team_names[row["team"]]] = row["tag"]
    tier_one = tier_one_teams(seasons, team_names)
    tier_one_regions = defaultdict(set)
    for event, year, row in tier_one_rows(seasons):
        tier_one_regions[row["id"]].add(home_region(event, year, row, played))

    players, unknown = {}, Counter()
    for event, year, rows in seasons:
        for row in rows:
            player = players.setdefault(row["id"], {
                "names": [], "teams": [], "regions": [], "roles": Counter()})
            player["names"].append(row["name"])
            player["teams"].append(team_names[row["team"]])
            player["regions"].append(home_region(event, year, row, played))
            player["roles"].update(row["roles"])
            player["country"] = COUNTRY_FIXES.get(row["id"], COUNTRIES.get(row["flag"], "Unknown"))
            if row["flag"] not in COUNTRIES:
                unknown[f"flag {row['flag'] or '(none)'} of {row['name']}"] += 1

    known = {player["id"]: player for player in known if "teams" in player}
    result = []
    for number, player in players.items():
        old = known.get(number, {})
        name = player["names"][-1]
        earlier = [*ALIASES.get(number, []), *old.get("aliases", []),
                   *filter(None, [old.get("name")]), *player["names"]]
        total = sum(player["roles"].values())
        entry = {
            "id": number,
            "name": name,
            "aliases": [alias for alias in dict.fromkeys(earlier) if alias != name],
            "photo": old["photo"] if "photo" in old else None if old else find_photo(site, number),
            "country": player["country"],
            # In the order first played, but with the latest team last.
            "teams": [team for team in dict.fromkeys(player["teams"]) if team != player["teams"][-1]]
                     + player["teams"][-1:],
            "regions": main_regions(player["regions"], tier_one_regions[number]),
            "roles": [role for role, maps in player["roles"].most_common() if maps >= MAIN_ROLE * total],
            # Only Tier 1 players can be guessed, so only they need winnings.
            "winnings": find_winnings(site, number) if tier_one[number] else None,
        }
        if tier_one[number] != entry["teams"]:
            entry["tier1Teams"] = tier_one[number]
        result.append({key: value for key, value in entry.items()
                       if (value or key not in ("aliases", "photo")) and not (key == "winnings" and value is None)})
    return sorted(result, key=lambda p: (p["name"].casefold(), int(p["id"]))), unknown


def find_photo(site, number):
    """The player's own picture. VLR.gg shows a silhouette of its own when it has none."""
    page = site.get(f"/player/{number}/")
    if 'class="player-header"' not in page:
        raise ValueError(f"VLR player {number}: not a player page")
    source = first(r'class="wf-avatar mod-player"[^>]*>\s*<div[^>]*>\s*<img src="([^"]+)"', page)
    return "https:" + source if source.startswith("//owcdn.net/img/") else None


def find_winnings(site, number):
    """Career prize money in US dollars, from the Total Winnings box on the player's page."""
    page = site.get(f"/player/{number}/", keep=False)
    found = re.search(r'Total Winnings\s*</div>\s*<span[^>]*>\s*\$([\d,]+)', page)
    return int(found.group(1).replace(",", "")) if found else None


def read_roster(path):
    """The players in an earlier players.js, or none if there isn't one."""
    if not path.exists():
        return []
    text = path.read_text(encoding="utf-8")
    start = text.find("[", text.find("window.PLAYERS ="))
    return json.JSONDecoder().raw_decode(text[start:])[0] if start >= 0 else []


def partner_players(page):
    """Read the players section only. Staff also have player links on VLR."""
    section = re.split(r"Current\s+Roster", page, flags=re.I)
    if len(section) != 2:
        raise ValueError("Missing VLR current roster")
    section = re.split(r">\s*staff\s*</div>", section[1], flags=re.I)[0]
    for row in re.findall(r'<div class="team-roster-item">\s*(.*?)</a>', section, re.S):
        status = first(r'team-roster-item-name-role">([^<]+)', row)
        if status.lower() not in ("", "sub"):
            continue
        number = first(r'href="/player/(\d+)/', row)
        name = first(r'team-roster-item-name-alias">.*?</i>\s*([^<]+)', row)
        if not number or not name:
            raise ValueError("Missing player name or ID in partner roster")
        yield number, name, first(r'flag mod-([a-z]+)', row), first(r'<img src="(//owcdn.net/img/[^"]+)"', row)


def add_partners(players, tags, partners, site):
    """Merge by VLR ID without promoting a player's past Challengers teams to Tier 1."""
    by_id = {p["id"]: p for p in players}
    assigned = {}
    for region, teams in partners.items():
        for team_id, team in teams.items():
            page = site.get(f"/team/{team_id}/", keep=False)
            tags[team] = first(r'team-header-tag">([^<]+)', page) or team
            for number, name, flag, photo in partner_players(page):
                if number in assigned:
                    raise ValueError(f"{name} listed on both {assigned[number]} and {team}")
                assigned[number] = team
                if number not in by_id:
                    player = {"id": number, "name": name, "teams": [], "regions": [], "roles": []}
                    if photo:
                        player["photo"] = "https:" + photo
                    by_id[number] = player
                    players.append(player)
                player = by_id[number]
                if player["name"] != name:
                    player.setdefault("aliases", []).append(player["name"])
                    player["name"] = name
                player["country"] = COUNTRY_FIXES.get(number, COUNTRIES.get(flag, player.get("country", "Unknown")))
                for key in ("teams", "tier1Teams"):
                    if key in player:
                        player[key] = [t for t in player[key] if t != team] + [team]
                if region not in player["regions"]:
                    player["regions"].append(region)
                if "winnings" not in player:
                    amount = find_winnings(site, number)
                    if amount is not None:
                        player["winnings"] = amount
    players.sort(key=lambda p: (p["name"].casefold(), int(p["id"])))


def write_roster(config_path, output, site):
    config = json.loads(config_path.read_text(encoding="utf-8-sig"))
    tags = {}
    players, unknown = build_roster(config, site, read_roster(output), team_tags=tags)
    as_of = config["events"][-1]["event"]
    if partners := config.get("partners"):
        add_partners(players, tags, partners["teams"], site)
        as_of += f" + {partners['season']} partner rosters"
    searchable = {team for p in players if p.get("tier1Teams", p["teams"]) for team in p["teams"]}
    tags = {team: tag for team, tag in tags.items() if team in searchable}
    rows = ",\n".join("  " + json.dumps(player, ensure_ascii=False) for player in players)
    output.write_text(
        "// VCT player history from VLR.gg. Made by update_players.py.\n"
        f"window.PLAYERS_AS_OF = {json.dumps(as_of, ensure_ascii=False)};\n"
        f"window.TEAM_TAGS = {json.dumps(tags, ensure_ascii=False, sort_keys=True, indent=2)};\n"
        f"window.PLAYERS = [\n{rows}\n];\n",
        encoding="utf-8",
    )
    print(f"Saved {len(players)} players to {output}")
    if unknown:
        print("Not recognised:", dict(unknown))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", type=Path, default=ROOT / "roster_events.json")
    parser.add_argument("--output", type=Path, default=ROOT / "players.js")
    parser.add_argument("--cache", type=Path, default=ROOT / ".vlr-cache",
                        help="where to keep the pages of finished events")
    args = parser.parse_args()
    try:
        write_roster(args.config, args.output, Site(args.cache))
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
