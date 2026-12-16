"""Run with python -B -m unittest tests.test_update_facts. All inputs are local."""
import contextlib
import datetime
import io
import json
import tempfile
import unittest
from pathlib import Path

import update_facts

TODAY = datetime.date(2026, 12, 16)
COLUMNS = ("Agent", "Usage: (maps played) pick rate", "Rounds played", "Rating", "Total kills", "Total deaths")


def agent(name, rounds, kills, deaths):
    cells = (f'<img src="/img/vlr/game/agents/{name}.png" alt="{name}">', "(9) 9%", rounds, "", kills, deaths)
    return f"<tr>{''.join(f'<td>{cell}</td>' for cell in cells)}</tr>"


def team(number, name, dates, role=""):
    notes = "".join(f'<div class="ge-text-light" style="white-space: nowrap;">\n{note} </div>'
                    for note in (f'<span class="wf-tag mod-light">{role}</span>' if role else "", *dates))
    return (f'<a class="wf-module-item " href="/team/{number}/x" style="padding: 15px;">'
            f'<div style="font-weight: 500;">\n{name} </div>{notes}</a>')


def event(title, year, *stages):
    """Each stage is (stage, place, team)."""
    rows = "".join(
        f'<div style="line-height: 1.2;"><span class="ge-text-light">\n{stage} &ndash;\n{place} </span>\n<br>\n'
        f'<span style="font-weight: 700;">$500</span>\n{name}\n</div>' for stage, place, name in stages)
    return (f'<a class="wf-module-item player-event-item mod-red " href="/event/1/x"><div style="flex: 1;">'
            f'<div class="text-of" style="width: 205px;">\n{title} </div>{rows}</div><div>\n{year} </div></a>')


def profile_page(name="Ace", flag="kh", aliases="", agents=(), current=(), past=(), events=(), span="all",
                 real="Robin Example"):
    """events are newest first, as on VLR.gg."""
    head = "".join(f'<th title="{column}">x</th>' for column in COLUMNS)
    other = f'<span>&ndash; aliases: <span style="font-style: italic;">{aliases}</span></span>' if aliases else ""
    return f"""
        <div class="player-header"><h1 class="wf-title"> {name} </h1>
          <h2 class="player-real-name ge-text-light">{real}</h2>{other}
          <i class="flag mod-{flag}"></i></div>
        <div class="wf-nav"></div>
        <a href="/player/1/x/?timespan={span}" class="player-stats-filter-btn mod-active" >{span}</a>
        <table><thead><tr>{head}</tr></thead><tbody>{''.join(agents)}</tbody></table>
        <h2 class="wf-label mod-large"> Current Teams </h2><div class="wf-card">{''.join(current)}</div>
        <h2 class="wf-label mod-large"> Past Teams </h2><div class="wf-card">{''.join(past)}</div>
        <div class="player-summary-container-2"><h2>Event Placements</h2>{''.join(events)}</div>"""


def member(number, name="Other", teams=("Org",), regions=("EMEA",), country="Turkey", roles=("Duelist",)):
    return {"id": str(number), "name": name, "teams": list(teams), "regions": list(regions),
            "country": country, "roles": list(roles)}


ROSTER = [member(1, "Ace")] + [member(number) for number in range(2, 101)]
PLAIN = profile_page()  # a profile with nothing to tell


def found(page, player=ROSTER[0], roster=ROSTER):
    """{kind: (score, text)} of a page's candidates."""
    facts = update_facts.candidates(player, update_facts.read_profile(page, TODAY), roster, TODAY)
    return {kind: (points, text) for points, kind, text in facts}


class ParsingTests(unittest.TestCase):
    def test_header_agents_and_aliases_without_the_real_name(self):
        profile = update_facts.read_profile(profile_page(
            aliases="Second, RobinX", agents=[agent("jett", 300, 250, 200), agent("kayo", 900, 700, 650)]), TODAY)
        self.assertEqual((profile.name, profile.flag, profile.aliases), ("Ace", "kh", ["Second"]))
        self.assertEqual(profile.agents, [("KAY/O", 900, 700, 650), ("Jett", 300, 250, 200)])
        self.assertNotIn("Robin", repr(profile))

    def test_aliases_that_spell_the_real_name_are_dropped(self):
        for real, alias in (("Tomáš Novák", "TomasNovak"), ("Łukasz Żak", "LukaszZak"), ("Jake Howlett", "J4ke H0wlett"),
                            ("Tomas Novak", "Novák"), ("", "Anything")):
            with self.subTest(alias=alias):
                page = profile_page(real=real, aliases=f"{alias}, Comet")
                self.assertEqual(update_facts.read_profile(page, TODAY).aliases, ["Comet"] if real else [])

    def test_team_spells(self):
        stays = update_facts.read_profile(profile_page(
            current=[team(1, "Now", ["joined in March 2023"])],
            past=[team(2, "Nation", ["joined in June 2026"]),
                  team(3, "Same", ["May 2021 – June 2022"]), team(3, "Same", ["May 2020 – May 2021"]),
                  team(4, "Bench", ["May 2019 – May 2020", "Inactive from March 2020"]),
                  team(5, "Staff", ["left in April 2019"], role="head coach"),
                  team(6, "Undated", ["May 2018 – May 2019", "Inactive"])]), TODAY).stays

        def month(year, number):
            return datetime.date(year, number, 1)
        self.assertEqual(stays, [
            ("Now", "", month(2023, 3), TODAY, True), ("Nation", "", month(2026, 6), None, False),
            ("Same", "", month(2020, 5), month(2022, 6), False),
            ("Bench", "", month(2019, 5), month(2020, 3), False),
            ("Staff", "head coach", None, month(2019, 4), False), ("Undated", "", month(2018, 5), None, False)])

    def test_events_are_judged_by_their_main_stage(self):
        events = update_facts.read_profile(profile_page(events=[
            event("Cup", 2026, ("Playoffs", "2nd", "Org"), ("Group Stage", "1st", "Org")),
            event("Mixed", 2025, ("Main Event", "1st", "Wrong"), ("Main Event", "2nd", "Org")),
            event("Early exit", 2024, ("Open Qualifier", "1st", "Org")),
            event("Half", 2023, ("Main Event: Swiss Stage", "1st", "Org"), ("Playoffs", "5th–6th", "Org")),
        ]), TODAY).events
        self.assertEqual(events, [
            ("Half", 2023, "5th–6th", "Org", {"Org"}),
            ("Early exit", 2024, "", "", {"Org"}), ("Mixed", 2025, "", "", set()),
            ("Cup", 2026, "2nd", "Org", {"Org"})])

    def test_worldwide_events(self):
        for title, name in {
            "Valorant Champions 2024": "Champions 2024",
            "Valorant Masters Toronto 2025": "Masters Toronto 2024",
            "Champions Tour 2023: LOCK//IN São Paulo": "LOCK//IN São Paulo 2024",
            "Valorant Champions Tour Stage 1: Masters Reykjavík": "Masters Reykjavík 2024",
            "Game Changers 2024 Championship: Berlin": "the Game Changers Championship 2024",
            "Esports World Cup 2024": "the Esports World Cup 2024",
            "Esports World Cup 2026: EMEA Qualifier": None,
            "Champions Tour Japan Stage 1: Masters": None,
            "Shanghai Esports Masters 2024": None,
            "Champions Tour 2024: EMEA Stage 1": None,
        }.items():
            with self.subTest(title=title):
                self.assertEqual(update_facts.worldwide(update_facts.Event(title, 2024, "1st", "Org", set())), name)

    def test_unusable_pages_are_refused(self):
        with self.assertRaises(ValueError):
            update_facts.read_profile("<p>Just a moment</p>", TODAY)
        with self.assertRaises(ValueError):  # numbers of the last 60 days only
            update_facts.read_profile(profile_page(agents=[agent("jett", 300, 250, 200)], span="60d"), TODAY)


class FactTests(unittest.TestCase):
    def test_rarer_is_better_up_to_a_limit(self):
        self.assertEqual(update_facts.score("titles", 0.5), 1)
        self.assertEqual(update_facts.score("titles", 2), 2)
        self.assertEqual(update_facts.score("titles", 50), 3)
        self.assertEqual(update_facts.score("country", 2), 1)  # the card already shows the country

    def test_worldwide_titles(self):
        facts = found(profile_page(events=[
            event("Valorant Champions 2025", 2025, ("Playoffs", "1st", "New Org")),
            event("Champions Tour 2024: Masters Madrid", 2024, ("Playoffs", "1st", "Org")),
            event("Valorant Champions 2023", 2023, ("Playoffs", "2nd", "Org")),
            event("Champions Tour 2023: Masters Tokyo", 2023, ("Playoffs", "2nd", "Org"))]))
        self.assertEqual(facts["comeback"][1],
                         "Ace finished second at Masters Tokyo 2023 and Champions 2023 before winning Masters Madrid 2024.")
        self.assertEqual(facts["two-teams"][1],
                         "Ace has won international titles under two team names, Org and New Org.")
        self.assertEqual(facts["champion"][1], "Ace is a world champion, having won Champions 2025 with New Org.")
        self.assertEqual(facts["finals"][1], "Ace has reached four international finals and won two of them.")
        self.assertNotIn("repeat", facts)

    def test_winning_a_qualifier_or_coming_third_is_no_title_or_final(self):
        facts = found(profile_page(events=[
            event("Valorant Champions 2025", 2025, ("Playoffs", "3rd", "Org")),
            event("Valorant Champions 2024", 2024, ("Playoffs", "3rd", "Org")),
            event("Cup Qualifier", 2024, ("Main Event", "1st", "Org")),
            event("Other Qualifier", 2024, ("Main Event", "1st", "Org"))]))
        self.assertFalse(facts.keys() & {"titles", "champion", "finals", "wins"})

    def test_one_team_spelled_two_ways_is_one_team(self):
        self.assertNotIn("two-teams", found(profile_page(events=[
            event("Valorant Champions 2025", 2025, ("Playoffs", "1st", "FNATIC")),
            event("Champions Tour 2023: Masters Tokyo", 2023, ("Playoffs", "1st", "Fnatic"))])))

    def test_regional_titles_and_missing_years(self):
        def facts(*teams):
            return found(profile_page(events=[
                event(f"VCT {year}: EMEA Stage 1", year, ("Playoffs", "1st", team))
                for year, team in zip((2026, 2025, 2024, 2022, 2021, 2020), teams)]))
        self.assertEqual(facts(*["Org"] * 6)["regional"][1],
                         "Ace has won six VCT regional titles since 2020, all with Org.")
        mixed = facts("Org", "Org", "Org", "Org", "Org", "Old Org")
        self.assertEqual(mixed["regional"][1], "Ace has won six VCT regional titles since 2020.")
        self.assertNotIn("every-year", mixed)  # nothing in 2023

    def test_kills_are_rounded_down(self):
        for kills, text in ((2999, "2,000"), (3000, "2,000"), (3001, "3,000")):
            facts = found(profile_page(agents=[agent("jett", 5000, kills, 3000)]))
            self.assertEqual(facts["kills"][1], f"Ace has more than {text} career kills on VLR.gg.")

    def test_second_places_in_the_year_of_the_title_are_no_comeback(self):
        self.assertNotIn("comeback", found(profile_page(events=[
            event("Valorant Champions 2023", 2023, ("Playoffs", "1st", "Org")),
            event("Champions Tour 2023: Masters Tokyo", 2023, ("Playoffs", "2nd", "Org")),
            event("Champions Tour 2023: LOCK//IN São Paulo", 2023, ("Playoffs", "2nd", "Org"))])))

    def test_same_title_twice_in_a_row(self):
        facts = found(profile_page(events=[
            event("Game Changers 2024 Championship: Berlin", 2024, ("Main Event", "1st", "Org")),
            event("Game Changers 2023 Championship: São Paulo", 2023, ("Main Event", "1st", "Org"))]))
        self.assertEqual(facts["repeat"][1],
                         "Ace won the Game Changers Championship two years in a row, in 2023 and 2024.")

    def test_agents(self):
        facts = found(profile_page(agents=[
            agent("cypher", 3000, 2000, 2000), agent("jett", 1000, 900, 600), agent("sova", 600, 600, 500)]),
            player=member(1, "Ace", roles=("Sentinel", "Initiator")))
        self.assertEqual(facts["one-agent"][1], "Cypher makes up 65% of Ace’s career rounds on VLR.gg.")
        self.assertEqual(facts["best-agent"][1],
                         "Ace has 900 kills to 600 deaths on Jett, a K:D of 1.50 on VLR.gg.")
        self.assertEqual(facts["off-role"][1],
                         "Ace has a better K:D on Jett (1.50) than on Cypher (1.00), the most-played agent.")
        self.assertFalse(found(profile_page(agents=[agent("cypher", 400, 900, 100)])))  # too few rounds

    def test_teams(self):
        facts = found(profile_page(
            current=[team(1, "Org", ["joined in March 2022"])],
            past=[team(2, "Team Ace", []), team(3, "Academy", ["May 2021 – June 2021"], role="coach")]))
        self.assertEqual(facts["stay"][1], "Ace has been with Org for more than four years, since March 2022.")
        self.assertEqual(facts["namesake"][1], "Ace has played for a team called Team Ace.")
        self.assertEqual(facts["coach"][1], "Ace has also been on the coaching staff of Academy.")
        staff = found(profile_page(past=[team(2, "Team Ace", [], role="manager")]))
        self.assertNotIn("namesake", staff)
        # A team left on the first of this month, which is also how VLR.gg's "December 2026" is read
        page = profile_page(past=[team(1, "Old Org", ["March 2022 – December 2026"])])
        first = datetime.date(2026, 12, 1)
        texts = [text for *_, text in update_facts.candidates(
            ROSTER[0], update_facts.read_profile(page, first), ROSTER, first)]
        self.assertEqual(texts, ["Ace spent more than four years with Old Org, from 2022 to 2026."])
        liquid = found(profile_page(past=[team(1, "Team Liquid", [])]), member(1, "Liquid"),
                       [member(2, teams=["Team Liquid"])])
        self.assertNotIn("namesake", liquid)

    def test_comparisons_with_the_list(self):
        player = member(1, "Ace", ["A", "B", "C", "D"], ["Pacific", "China", "EMEA"], "Cambodia")
        roster = [player, *ROSTER[1:]]
        facts = found(PLAIN, player, roster)
        self.assertEqual(facts["teams"][1], "Ace has played Tier 1 events under four team names, "
                                            "more than 99% of the players in our list.")
        self.assertEqual(facts["regions"][1], "Ace has played Tier 1 events in two regions: Pacific and EMEA.")
        self.assertEqual(facts["country"], (
            1, "Ace is the only player representing Cambodia in our list of Tier 1 players."))
        # Not when VLR.gg shows another flag than players.js.
        self.assertNotIn("country", found(profile_page(flag="vn"), player, roster))

    def test_aliases_that_only_differ_in_spelling_are_dull(self):
        self.assertEqual(found(profile_page(aliases="Comet"))["alias"][1],
                         "VLR.gg also knows Ace by another name, Comet.")
        self.assertNotIn("alias", found(profile_page(aliases="4c3, AceOne")))

    def test_wording(self):
        long_name = "ThisIsQuiteALongName"
        page = profile_page(
            name=long_name, aliases="Comet", flag="kh",
            agents=[agent("sage", 9000, 9500, 6000), agent("jett", 900, 1200, 600)],
            current=[team(1, "An Organisation With A Long Name", ["joined in March 2021"])],
            past=[team(2, "Staff", [], role="coach"), team(3, f"Team {long_name}", [])],
            events=[event(title, year, ("Playoffs", place, "An Organisation With A Long Name"))
                    for title, year, place in (
                        ("VCT 2026: EMEA Stage 1", 2026, "1st"), ("Valorant Champions 2025", 2025, "1st"),
                        ("Valorant Champions 2024", 2024, "1st"), ("VCT 2024: EMEA Stage 1", 2024, "1st"),
                        ("Valorant Masters Tokyo 2023", 2023, "2nd"), ("Valorant Masters Berlin 2022", 2022, "2nd"),
                        ("Cup", 2021, "5th"), ("Cup", 2020, "5th"))])
        player = member(1, long_name, "ABCDE", ["Americas", "EMEA", "Pacific"], "Cambodia")
        facts = found(page, player, [player, *ROSTER[1:]])
        self.assertGreater(len(facts), 15)
        for kind, (_, text) in facts.items():
            with self.subTest(kind=kind):
                self.assertLessEqual(len(text), update_facts.MAX_LENGTH)
                self.assertRegex(text, r"^[^!\n]+[^.!]\.$")
                self.assertNotRegex(text, r"Robin|Example|\bever\b")
                if kind in ("teams", "country"):
                    self.assertIn("in our list", text)

    def test_a_name_that_reads_like_part_of_the_sentence_is_quoted(self):
        facts = found(profile_page(events=[event("Valorant Champions 2024", 2024, ("Playoffs", "1st", "Org"))]),
                      member(1, "nobody"))
        self.assertEqual(facts["champion"][1], "“nobody” is a world champion, having won Champions 2024 with Org.")


class FakeSite:
    def __init__(self, pages):
        self.pages, self.read = pages, []

    def get(self, path):
        self.read.append(path)
        page = self.pages[path.split("/")[2]]
        if isinstance(page, Exception):
            raise page
        return page


class FileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.output = Path(tmp.name) / "facts.js"
        self.star = profile_page(events=[event("Valorant Champions 2024", 2024, ("Playoffs", "1st", "Org"))])

    def update(self, ids, pages, **options):
        site = FakeSite(pages)
        with contextlib.redirect_stdout(io.StringIO()) as printed:
            self.worked = update_facts.update(ids, self.output, ROSTER, site, TODAY, **options)
        return site.read, printed.getvalue()

    def save(self, **players):
        players = {key.strip("_"): {"text": "Old.", "source": {"label": "L", "url": "https://example.com"}, "kind": kind}
                   for key, kind in players.items()}
        update_facts.save_facts(self.output, players, datetime.date(2026, 1, 1))
        return players

    def test_file_format(self):
        read, _ = self.update(["1"], {"1": self.star})
        self.assertEqual(read, ["/player/1/?timespan=all"])
        self.assertEqual(self.output.read_text(encoding="utf-8"), """\
// Fun facts for the player card, built by update_facts.py.
window.FACTS = {
  "asOf": "2026-12-16",
  "players": {
    "1": {
      "text": "Ace is a world champion, having won Champions 2024 with Org.",
      "source": {
        "label": "VLR.gg",
        "url": "https://www.vlr.gg/player/1"
      },
      "kind": "champion"
    }
  }
};
""")
        before = self.output.read_bytes()
        self.update(["1"], {"1": self.star})
        self.assertEqual(self.output.read_bytes(), before)

    def test_new_facts_join_the_old_ones(self):
        old = self.save(_5="agents", _1="agents")
        self.update(["1"], {"1": self.star})
        facts = update_facts.read_facts(self.output)
        self.assertEqual(list(facts), ["1", "5"])
        self.assertEqual((facts["1"]["kind"], facts["5"]), ("champion", old["5"]))

    def test_facts_written_by_hand_are_never_touched(self):
        for kind in ("interview", "Interview", "podcast", None):
            with self.subTest(kind=kind):
                old = self.save(_1=kind)
                read, _ = self.update(["1"], {"1": self.star})
                self.assertEqual((read, update_facts.read_facts(self.output)), ([], old))

    def test_a_file_that_would_lose_facts_is_refused(self):
        entry = '"1": {"text": "Old.", "kind": "%s"}'
        for text in ('window.FACTS = {"players": {%s, %s}};' % (entry % "interview", entry % "agents"),
                     '// window.FACTS = {"players": {}};', 'window.FACTS = {"players": {%s};' % (entry % "agents")):
            with self.subTest(text=text):
                self.output.write_text(text, encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "^facts.js: "):
                    self.update(["1"], {"1": self.star})
                self.assertEqual(self.output.read_text(encoding="utf-8"), text)
        self.output.write_text('// window.FACTS = {"players": {}};\nwindow.FACTS = {"players": {%s}};' % (
            entry % "interview"), encoding="utf-8")
        self.assertEqual(list(update_facts.read_facts(self.output)), ["1"])

    def test_a_failed_save_keeps_the_old_file(self):
        self.output.write_text('window.FACTS = {"players": {"5": {"text": "\\ud83d", "kind": "interview"}}};',
                               encoding="utf-8")
        before = self.output.read_bytes()
        with self.assertRaises(ValueError):
            self.update(["1"], {"1": self.star})
        self.assertEqual(self.output.read_bytes(), before)
        self.assertEqual([file.name for file in self.output.parent.iterdir()], ["facts.js"])

    def test_player_without_an_interesting_fact_is_left_out(self):
        self.save(_1="agents", _5="agents")
        self.update(["1"], {"1": PLAIN})
        self.assertEqual(list(update_facts.read_facts(self.output)), ["5"])

    def test_an_odd_profile_is_skipped(self):
        old = self.save(_2="agents")
        odd = profile_page(past=[team(1, "Org", ["Sept 2022 – May 2023"])])
        _, printed = self.update(["1", "2", "3"], {"1": self.star, "2": odd, "3": self.star})
        facts = update_facts.read_facts(self.output)
        self.assertEqual((list(facts), facts["2"], self.worked), (["1", "2", "3"], old["2"], False))
        self.assertIn("VLR player 2: cannot read the profile", printed)
        self.update(["1"], {"1": self.star})
        self.assertTrue(self.worked)

    def test_a_refused_request_stops_the_run_and_keeps_what_was_found(self):
        self.save(_2="agents")
        with self.assertRaises(ValueError):
            self.update(["1", "2", "3"], {"1": self.star, "2": ValueError("status 403"), "3": self.star})
        self.assertEqual(list(update_facts.read_facts(self.output)), ["1", "2"])

    def test_show_saves_nothing(self):
        _, printed = self.update(["1"], {"1": self.star}, show=True)
        self.assertIn("2.21 champion", printed)
        self.assertFalse(self.output.exists())

    def test_players_of_the_puzzles(self):
        puzzles = self.output.with_name("puzzles.js")
        puzzles.write_text("""// player   The answer
            { id: 2, player: { id: "20", name: "A" } }, { id: 1, player: { id: "10", name: "B" } },
            { id: 3, player: { id: "20", name: "A" } }""", encoding="utf-8")
        self.assertEqual(update_facts.puzzle_players(puzzles), ["20", "10"])


if __name__ == "__main__":
    unittest.main()
