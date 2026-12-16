"""Build facts.js, one fun fact per player for the player card, from VLR.gg profiles.

  python update_facts.py              the players in puzzles.js
  python update_facts.py 438 17976    these players, by VLR id
  python update_facts.py --show 438   print what could be said with the scores, and save nothing

Everything a profile supports becomes a candidate, and the one with the best score is kept.
  score   how interesting the kind of fact is, times how rare it is
  rarity  1 when about 1 in 10 Tier 1 players can say the same, 2 for 1 in 100, at most 3
Teams, regions and countries are counted in players.js. KINDS has estimates for the rest.
A player whose best score is under MIN_SCORE is left out. Entries of the kind "interview" are
written by hand, and this script never changes them. The same goes for any kind not in KINDS.
"""
import argparse
import datetime
import html
import json
import math
import re
import sys
import unicodedata
from collections import defaultdict, namedtuple
from difflib import SequenceMatcher
from pathlib import Path

from update_players import COUNTRIES, ROOT, VLR, Site, first, read_roster
from update_popularity import read_data, save, vlr_id

MAX_LENGTH = 110
MIN_SCORE = 1
MIN_ROUNDS = 1000  # fewer rounds than this, in all or on one agent, say little

# Names that read like part of the sentence are put in quotes, or it says "nobody is a world champion".
ODD_NAMES = set("all any anyone everyone everything few he i it just less many more most never no nobody none "
                "not nothing one only she some someone something they this we what who you".split())

# kind: (how interesting it is, the value 1 in 10 players reach, the value 1 in 100 reach)
# The estimates come from 24 profiles, half of them picked at random.
KINDS = {
    "titles": (1, 0.5, 2),        # worldwide events won
    "finals": (1, 1, 4),          # worldwide finals reached
    "regional": (0.8, 0.5, 3.5),  # VCT regional titles
    "wins": (0.8, 10, 17),        # events won, of any size
    "sides": (0.9, 12, 25),       # team names on the list of placements
    "agents": (0.9, 18, 25),      # different agents
    "one-agent": (0.9, 65, 85),   # percentage of rounds on one agent
    "best-agent": (0.9, 1.3, 1.5),  # kills per death on one agent
    "off-role": (1, 0.1, 0.3),    # how much better that is on an agent from another role
    "kills": (0.8, 9000, 15000),
    "stay": (0.9, 3, 5.5),        # years with one team
    # These come with a rarity instead of a value.
    "champion": (1.3, 1, 2),      # won Valorant Champions
    "repeat": (1, 1, 2),          # won the same worldwide event two years in a row
    "comeback": (1, 1, 2),        # lost worldwide finals before winning one
    "two-teams": (1, 1, 2),       # won worldwide events with different teams
    "every-year": (1, 1, 2),      # placed every year since 2020
    "main": (0.9, 1, 2),          # a most-played agent that few others have
    "coach": (0.9, 1, 2),
    "namesake": (1, 1, 2),        # played for "Team <name>"
    "alias": (1, 1, 2),
    "regions": (0.9, 1, 2),
    "teams": (0.9, 1, 2),
    "country": (0.5, 1, 2),
}

AGENTS = {
    "Duelist": "Iso Jett Neon Phoenix Raze Reyna Waylay Yoru",
    "Initiator": "Breach Fade Gekko KAY/O Skye Sova Tejo",
    "Controller": "Astra Brimstone Clove Harbor Omen Viper",
    "Sentinel": "Chamber Cypher Deadlock Killjoy Sage Vyse Veto",
}
ROLE = {agent: role for role, agents in AGENTS.items() for agent in agents.split()}
RARE_MAINS = {"Phoenix", "Iso", "Gekko", "KAY/O", "Tejo", "Clove", "Harbor", "Deadlock", "Sage", "Vyse"}

# The stage that decides an event. Group stages and qualifiers are left out.
MAIN_STAGE = re.compile(r"(Main Event|Main Stage|Playoffs|Grand Finals?|Finals|Knockouts|Tournament)\b")
WORLDWIDE = re.compile(r"(?:Valorant )?(?:Champions Tour [^:]*: )?"
                       r"(Champions|Masters [^\d:]+?|LOCK//IN [^\d:]+?|Esports World Cup)(?: \d{4})?", re.I)
REGIONAL = re.compile(r"(?:VCT|Champions Tour) \d{4}: (?:Americas|EMEA|Pacific|China) (?:Kickoff|Stage \d|League)")

Profile = namedtuple("Profile", "name flag aliases agents stays events")
Agent = namedtuple("Agent", "name rounds kills deaths")
# start and end are dates, or None when VLR.gg has none. here: still playing for the team
Stay = namedtuple("Stay", "team role start end here")
Event = namedtuple("Event", "title year place team teams")


def plain(markup):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", markup)).split())


def read_profile(page, today):
    if 'class="player-header"' not in page:
        raise ValueError("not a VLR.gg player page")
    header = page.split('class="player-header"')[1].split('class="wf-nav"')[0]
    agents = read_agents(page)
    if agents and not re.search(r'timespan=all" class="[^"]*mod-active', page):
        raise ValueError("the page does not cover the whole career")
    return Profile(
        name=plain(first(r"<h1[^>]*>(.*?)</h1>", header)), flag=first(r"flag mod-([a-z]+)", header),
        aliases=read_aliases(header), agents=agents, stays=read_stays(page, today), events=read_events(page))


def letters(text):
    """Lowercase without accents, and with the letters that digits stand for: J4kë is jake."""
    text = text.casefold().translate(str.maketrans("013457łøđı", "oleastlodi"))
    return "".join(char for char in unicodedata.normalize("NFKD", text) if not unicodedata.combining(char))


def read_aliases(header):
    """Other in-game names. One that gives away part of the player's real name is dropped, and so is
    every alias when VLR.gg has no real name to compare with."""
    real = re.findall(r"\w{2,}", letters(plain(first(r'player-real-name[^>]*>(.*?)</h2>', header))))
    names = plain(first(r"alias(?:es)?:\s*<span[^>]*>(.*?)</span>", header)).split(",")
    return [name.strip() for name in names if real and name.strip()
            and not any(word in letters(name) or letters(name.strip()) in word for word in real)]


def read_agents(page):
    """Career numbers per agent, most played first."""
    columns = re.findall(r'<th\b[^>]*title="([^"]*)"', page)
    agents = []
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", page, re.S):
        name = first(r"/agents/([\w-]+)\.png", row)
        cells = dict(zip(columns, map(plain, re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.S))))
        if name and cells:
            numbers = (int(cells[key] or 0) for key in ("Rounds played", "Total kills", "Total deaths"))
            agents.append(Agent("KAY/O" if name == "kayo" else name.capitalize(), *numbers))
    return sorted(agents, key=lambda agent: -agent.rounds)


def read_stays(page, today):
    """The teams of a player, latest first. Spells that follow each other at one team are joined."""
    parts = re.split(r">\s*(Current|Past) Teams\s*</h2>", page.split('class="player-summary-container-2"')[0])
    stays = []
    for when, part in zip(parts[1::2], parts[2::2]):
        for number, item in re.findall(r'href="/team/(\d+)/[^"]*"[^>]*>(.*?)</a>', part, re.S):
            notes = [plain(note) for note in re.findall(r'class="ge-text-light"[^>]*>(.*?)</div>', item, re.S)]
            dates = [[datetime.datetime.strptime(date, "%B %Y").date()
                      for date in re.findall(r"[A-Z][a-z]+ \d{4}", note)] for note in notes]
            role = " ".join(note for note, found in zip(notes, dates)
                            if note and not found and not note.startswith(("left", "Inactive")))
            start = end = None
            here = when == "Current"
            for note, found in zip(notes, dates):
                if note.startswith(("left", "Inactive")):
                    end, here = found[0] if found else None, False
                elif found:
                    start, end = found[0], today if when == "Current" else None
                    if len(found) > 1:
                        end = found[1]
            team = plain(first(r'font-weight: 500;">(.*?)</div>', item))
            if stays and stays[-1][0] == number and not role and not stays[-1][1].role \
                    and end and stays[-1][1].start == end:
                later = stays.pop()[1]
                end, here = later.end, later.here
            stays.append((number, Stay(team, role, start, end, here)))
    return [stay for _, stay in stays]


def read_events(page):
    """Event placements, oldest first. VLR.gg sometimes lists a team the player was not on next
    to the right one, at the same stage. Such a stage is ignored."""
    events = []
    for item in re.findall(r'<a class="wf-module-item player-event-item[^>]*>(.*?)</a>', page, re.S):
        stages = defaultdict(list)
        for label, team in re.findall(r'class="ge-text-light">(.*?)</span>\s*<br>(.*?)</div>', item, re.S):
            stage, _, place = plain(label).rpartition(" – ")
            stages[stage].append((place.strip("– "), plain(re.sub(r"<span.*?</span>", "", team, flags=re.S))))
        sure = {stage: rows[0] for stage, rows in stages.items() if len({team for _, team in rows}) == 1}
        place, team = next((row for stage, row in sure.items() if MAIN_STAGE.fullmatch(stage)), ("", ""))
        events.append(Event(
            plain(first(r'class="text-of"[^>]*>(.*?)</div>', item)),
            int(re.findall(r"<div>\s*(\d{4})\s*</div>", item)[-1]),
            place, team, {team for _, team in sure.values()}))
    return events[::-1]


def worldwide(event):
    """A short name for an event with teams from all over the world, else None."""
    if re.search(r"Game Changers (?:\d{4} )?Championship\b(?!.*Qualifier)", event.title):
        return f"the Game Changers Championship {event.year}"
    found = WORLDWIDE.fullmatch(event.title)
    if found:
        return f"{'the ' if found[1].startswith('Esports') else ''}{found[1]} {event.year}"
    return None


def spell(number):
    words = "zero one two three four five six seven eight nine ten".split()
    return words[number] if number < len(words) else f"{number:,}"


def listing(names):
    return f"{', '.join(names[:-1])} and {names[-1]}"


def event_facts(name, events):
    """Each fact is a kind, a value for KINDS and one or more wordings, the preferred one first."""
    wins = [event for event in events if event.place == "1st" and "Qualifier" not in event.title]
    won = [(worldwide(event), event) for event in wins if worldwide(event)]
    finals = [event for event in events if worldwide(event) and event.place in ("1st", "2nd")]
    if len(won) == 1:
        label, event = won[0]
        yield "titles", 1, f"{name} won {label} with {event.team}.", f"{name} won {label}."
    elif won:
        text = f"{name} has won {spell(len(won))} international titles"
        yield ("titles", len(won), f"{text}: {listing([label for label, _ in won])}.",
               f"{text}, the first at {won[0][0]}.")
    for label, event in won:
        if label.startswith("Champions"):
            yield "champion", 1.7, f"{name} is a world champion, having won {label} with {event.team}."
        if any(label == f"{other[:-4]}{event.year}" and later.year == event.year + 1
               for other, later in won):
            yield ("repeat", 2.2, f"{name} won {label[:-5]} two years in a row, "
                   f"in {event.year} and {event.year + 1}.")
    teams = list({event.team.casefold(): event.team for _, event in won}.values())
    if len(teams) > 1:  # they can be two names of one organisation
        yield ("two-teams", 2.3, f"{name} has won international titles under {spell(len(teams))} "
               f"team names, {listing(teams)}.")
    lost = [worldwide(event) for event in finals if won and event.year < won[0][1].year]
    if len(lost) > 1:
        yield ("comeback", 2.2, f"{name} finished second at {lost[-2]} and {lost[-1]} before winning {won[0][0]}.",
               f"{name} finished second at {spell(len(lost))} international events before winning {won[0][0]}.")
    if len(finals) > max(1, len(won)):
        yield "finals", len(finals), (
            f"{name} has reached {spell(len(finals))} international finals and won {spell(len(won))} of them."
            if won else f"{name} has finished second at {spell(len(finals))} international events.")

    regional = [event for event in wins if REGIONAL.fullmatch(event.title)]
    if len(regional) > 1:
        text = f"{name} has won {spell(len(regional))} VCT regional titles since {regional[0].year}"
        if len({event.team for event in regional}) == 1:
            yield "regional", len(regional), f"{text}, all with {regional[0].team}.", f"{text}."
        else:
            yield "regional", len(regional), f"{text}."
    if len(wins) > 1:
        yield "wins", len(wins), f"{name} has finished first at {spell(len(wins))} events, going by VLR.gg."
    years = {event.year for event in events}
    if len(years) > 5 and years == set(range(2020, max(years) + 1)):
        yield ("every-year", 1, f"{name} has placed at an event every year "
               f"from VALORANT’s release in 2020 to {max(years)}.")
    sides = {team.casefold() for event in events for team in event.teams}
    if len(sides) > 1:
        yield ("sides", len(sides), f"{name} has entered events under {spell(len(sides))} team names, "
               "going by VLR.gg.")


def agent_facts(name, agents, roles):
    rounds = sum(agent.rounds for agent in agents)
    if rounds < MIN_ROUNDS:
        return
    top, share = agents[0], 100 * agents[0].rounds / rounds
    yield "agents", len(agents), f"{name} has played {spell(len(agents))} different agents in matches on VLR.gg."
    yield "one-agent", share, f"{top.name} makes up {share:.0f}% of {name}’s career rounds on VLR.gg."
    if top.name in RARE_MAINS:
        yield ("main", 1.3, f"{name}’s most-played agent is {top.name}, "
               f"with {share:.0f}% of career rounds on VLR.gg.")
    kills = sum(agent.kills for agent in agents)
    if kills > 1000:
        yield "kills", kills, f"{name} has more than {(kills - 1) // 1000 * 1000:,} career kills on VLR.gg."

    def ratio(agent):
        return agent.kills / max(1, agent.deaths)
    best = max(agents, key=lambda agent: (agent.rounds >= MIN_ROUNDS, ratio(agent)))
    if best.rounds >= MIN_ROUNDS:
        yield ("best-agent", ratio(best), f"{name} has {best.kills:,} kills to {best.deaths:,} deaths "
               f"on {best.name}, a K:D of {ratio(best):.2f} on VLR.gg.")
    others = [agent for agent in agents if agent.rounds >= 400 and top.name in ROLE and agent.name in ROLE
              and ROLE[agent.name] not in (ROLE[top.name], *roles) and ratio(agent) > ratio(top) + 0.05]
    if others:
        best = max(others, key=ratio)
        yield ("off-role", ratio(best) - ratio(top), f"{name} has a better K:D on {best.name} ({ratio(best):.2f}) "
               f"than on {top.name} ({ratio(top):.2f}), the most-played agent.")


def team_facts(name, stays, known, today):
    """known has the Tier 1 team names, so that a player called Liquid has no "own" team."""
    spells = [(((stay.end.year - stay.start.year) * 12 + stay.end.month - stay.start.month - 1) / 12, stay)
              for stay in stays if stay.start and stay.end and not stay.role]
    years, stay = max(spells, key=lambda spell: spell[0], default=(0, None))
    if years >= 2:
        length = f"more than {spell(int(years))} years"
        yield "stay", years, (
            f"{name} has been with {stay.team} for {length}, since {stay.start:%B %Y}." if stay.here
            else f"{name} spent {length} with {stay.team}, from {stay.start.year} to {stay.end.year}.")
    coached = [stay.team for stay in stays if "coach" in stay.role]
    if coached:
        yield "coach", 1.5, f"{name} has also been on the coaching staff of {coached[0]}."
    for stay in stays:
        if stay.team.casefold() == f"team {name.strip('“”')}".casefold() and stay.team not in known and not stay.role:
            yield "namesake", 1.8, f"{name} has played for a team called {stay.team}."


def alias_facts(name, aliases):
    def key(text):
        return re.sub(r"\W", "", letters(text))
    for alias in aliases:
        if key(alias) and key(alias) not in key(name) and key(name) not in key(alias) \
                and SequenceMatcher(None, key(alias), key(name)).ratio() < 0.6:
            yield "alias", 1, f"VLR.gg also knows {name} by another name, {alias}."


def home_regions(player):
    """Chinese teams played in Pacific before they had a region of their own, so those count as one."""
    regions = [region for region in player["regions"] if region != "Unknown"]
    return [region for region in regions if region != "China" or "Pacific" not in regions]


def list_facts(name, player, roster, flag):
    """Comparisons with players.js. It is incomplete, so the wording always says it is our list."""
    def rarity(test):
        return math.log10(len(roster) / sum(map(test, roster)))
    teams, regions, country = len(player["teams"]), home_regions(player), player["country"]
    if teams > 3:
        fewer = 100 * sum(len(other["teams"]) < teams for other in roster) // len(roster)
        yield ("teams", rarity(lambda other: len(other["teams"]) >= teams),
               f"{name} has played Tier 1 events under {spell(teams)} team names, "
               f"more than {fewer}% of the players in our list.")
    if len(regions) > 1:
        places = ["the Americas" if region == "Americas" else region for region in regions]
        yield ("regions", rarity(lambda other: len(home_regions(other)) >= len(regions)),
               f"{name} has played Tier 1 events in {spell(len(regions))} regions: {listing(places)}.")
    same = sum(other["country"] == country for other in roster)
    if same <= 5 and COUNTRIES.get(flag) == country and country != "Not listed":
        the = "the " if country.startswith(("Netherlands", "Dominican", "United")) else ""
        few = "the only player" if same == 1 else f"one of only {spell(same)} players"
        yield ("country", rarity(lambda other: other["country"] == country),
               f"{name} is {few} representing {the}{country} in our list of Tier 1 players.")


def score(kind, value):
    interesting, common, rare = KINDS[kind]
    return round(interesting * min(3, 1 + (value - common) / (rare - common)), 2)


def candidates(player, profile, roster, today):
    """Every fact as (score, kind, text), best first. player is None for someone not in players.js."""
    name = player["name"] if player else profile.name
    if name.casefold() in ODD_NAMES:
        name = f"“{name}”"
    found = [*event_facts(name, profile.events),
             *agent_facts(name, profile.agents, player["roles"] if player else []),
             *team_facts(name, profile.stays, {team for other in roster for team in other["teams"]}, today),
             *alias_facts(name, profile.aliases),
             *(list_facts(name, player, roster, profile.flag) if player else [])]
    facts = []
    for kind, value, *texts in found:
        text = next((text for text in texts if len(text) <= MAX_LENGTH), None)
        if text:
            facts.append((score(kind, value), kind, text))
    return sorted(facts, key=lambda fact: (-fact[0], fact[1], fact[2]))


def read_facts(path):
    """The entries of an earlier facts.js, or none if there isn't one."""
    if not path.exists():
        return {}
    return read_data(path, "FACTS")[1]["players"]


def save_facts(path, players, today):
    data = {"asOf": today.isoformat(), "players": {key: players[key] for key in sorted(players, key=int)}}
    save(path, "// Fun facts for the player card, built by update_facts.py.\n"
               f"window.FACTS = {json.dumps(data, ensure_ascii=False, indent=2)};\n")


def puzzle_players(path):
    return list(dict.fromkeys(re.findall(r'\bplayer:\s*\{\s*id:\s*"(\d+)"', path.read_text(encoding="utf-8"))))


def update(ids, output, roster, site, today, show=False):
    """Finds a fact for each VLR id and adds them to output. With show it only prints.
    Returns whether every profile could be read."""
    facts, done, worked = read_facts(output), 0, True
    players = {player["id"]: player for player in roster}
    try:
        for number in ids:
            if number in facts and facts[number].get("kind") not in KINDS and not show:
                print(f"{number}: kept the fact written by hand")
                continue
            page = site.get(f"/player/{number}/?timespan=all")
            try:
                profile = read_profile(page, today)
            except (IndexError, KeyError, ValueError) as error:
                print(f"VLR player {number}: cannot read the profile ({error}). An old fact stays.")
                worked = False
                continue
            found = candidates(players.get(number), profile, roster, today)
            done += 1
            if show:
                print(number, profile.name)
                for points, kind, text in found:
                    print(f"  {points:.2f} {kind:10} {text}")
                continue
            facts.pop(number, None)
            if found and found[0][0] >= MIN_SCORE:
                _, kind, text = found[0]
                facts[number] = {
                    "text": text, "source": {"label": "VLR.gg", "url": f"{VLR}/player/{number}"}, "kind": kind}
            print(f"{profile.name}: {facts[number]['text'] if number in facts else 'nothing interesting enough'}")
    finally:  # when VLR.gg stops answering the run ends, but what was found before that is kept
        if done and not show:
            save_facts(output, facts, today)
    return worked


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="replace")  # Some Windows consoles cannot show every name.
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ids", nargs="*", type=vlr_id, help="VLR ids, by default those of the players in puzzles.js")
    parser.add_argument("--show", action="store_true", help="print all candidates and save nothing")
    parser.add_argument("--output", type=Path, default=ROOT / "facts.js")
    parser.add_argument("--cache", type=Path, help="a folder to keep pages in, for trying things out")
    args = parser.parse_args()
    try:
        if not update(args.ids or puzzle_players(ROOT / "puzzles.js"), args.output,
                      read_roster(ROOT / "players.js"), Site(args.cache), datetime.date.today(), args.show):
            parser.exit(1, "Some profiles could not be read, see above.\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
