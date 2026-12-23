"""Offline integration tests for the VLR roster importer."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import update_players


STAGE = '<input name="stage[]" value="7" data-n="Playoffs">'


def row(profile, name, tag, maps, flag="ca"):
    return f"""
        <tr><td class="mod-player">
          <a href="/player/{profile}/player"><i class="flag mod-{flag}"></i>
            <div class="st-pl-name mod-show">{name}</div>
            <div class="st-pl-country">{tag}</div>
          </a></td><td data-col="maps">{maps}</td></tr>"""


def team(number, name, player):
    return f"""
        <div class="wf-card event-team">
          <a class="event-team-name" href="/team/{number}/team">{name}</a>
          <a href="/player/{player}/player">Player</a>
        </div>"""


class FakeSite(dict):
    """Unexpected requests fail immediately, including unnecessary profile lookups."""

    def get(self, path, keep=True):
        return self[path]

    def event(self, number, year, teams, rows, **roles):
        self[f"/event/{number}/"] = f"""
            <div>Dates</div><div class="value">May 1 – 5, {year}</div>
            <a href="/event/{number}/test/playoffs" class="wf-subnav-item mod-active">Playoffs</a>
            {teams}"""
        stats = f"/event/stats/{number}/"
        self[stats] = STAGE + '<tr><th class="mod-player">Player</th></tr>' + rows
        for role in ("duelist", "initiator", "controller", "sentinel"):
            self[stats + "?role%5B%5D=" + role] = "<table>" + roles.get(role, "") + "</table>"


class RosterTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.output = Path(tmp.name) / "players.js"
        self.config_path = Path(tmp.name) / "events.json"
        self.config = {
            "events": [
                {"event": "First event", "url": "https://www.vlr.gg/event/stats/1/first", "region": "Pacific"},
                {"event": "Next event", "url": "https://www.vlr.gg/event/stats/2/next", "region": "EMEA"},
            ],
            "teams": {"100": "First Team"},
        }
        self.config_path.write_text(json.dumps(self.config), encoding="utf-8")
        self.site = FakeSite()
        self.site.event(1, 2021, team(100, "Team ABC", 10), row(10, "Former", "ABC", 6),
                        duelist=row(10, "Former", "ABC", 5), sentinel=row(10, "Former", "ABC", 1))
        self.site.event(2, 2025, team(200, "Apeks", 10) + team(300, "FNATIC", 20),
                        row(20, "New", "FNC", 3, "gb") + row(10, "New", "APK", 2),
                        initiator=row(10, "New", "APK", 2), controller=row(20, "New", "FNC", 3, "gb"))
        self.site["/player/10/"] = '<div class="player-header"></div>'
        self.site["/player/20/"] = (
            '<div class="player-header"><div class="wf-avatar mod-player">'
            '<div><img src="//owcdn.net/img/20.png"></div></div></div>')

    def test_transfer_and_rename_keep_identity_even_when_another_player_has_the_same_name(self):
        del self.site["/player/10/"]
        known = [{"id": "10", "name": "Former", "aliases": ["Earlier"], "teams": ["First Team"],
                  "photo": "https://owcdn.net/img/10.png"}]
        players, warnings = update_players.build_roster(self.config, self.site, known)
        self.assertFalse(warnings)
        self.assertEqual([(p["id"], p["name"]) for p in players], [("10", "New"), ("20", "New")])
        self.assertEqual(players[0]["aliases"], ["Earlier", "Former"])
        self.assertEqual(players[0]["teams"], ["First Team", "Apeks"])
        self.assertEqual(players[0]["regions"], ["Pacific", "EMEA"])
        self.assertEqual(players[0]["photo"], known[0]["photo"])
        self.assertEqual(players[1]["teams"], ["FNATIC"])
        self.assertEqual(players[1]["country"], "United Kingdom")
        self.assertNotIn("aliases", players[1])

    def test_listed_nicknames_are_added_to_the_generated_player(self):
        with mock.patch.object(update_players, "ALIASES", {"10": ["Nick"]}):
            players, _ = update_players.build_roster(self.config, self.site)
        self.assertEqual(players[0]["aliases"], ["Nick", "Former"])

    def test_pacific_and_china_need_a_tier_one_team_there(self):
        # The first event isn't Tier 1, so its region goes once the player joins a Chinese league.
        self.config["events"][1].update(event="VCT 2025 China Stage 1", region="China")
        players, _ = update_players.build_roster(self.config, self.site)
        self.assertEqual(players[0]["regions"], ["China"])
        self.assertEqual(update_players.main_regions(["Pacific", "China"], {"Pacific", "China"}),
                         ["Pacific", "China"])
        self.assertEqual(update_players.main_regions(["EMEA", "Pacific", "China"], {"China"}),
                         ["EMEA", "China"])
        self.assertEqual(update_players.main_regions(["Pacific"], set()), ["Pacific"])

    def test_a_team_can_have_its_own_region_at_an_event(self):
        self.config["events"][1]["regions"] = {"Apeks": "China"}
        players, _ = update_players.build_roster(self.config, self.site)
        self.assertEqual(players[0]["regions"], ["Pacific", "China"])
        self.assertEqual(players[1]["regions"], ["EMEA"])

    def test_team_tile_requires_a_qualifying_appearance_for_that_player(self):
        def season(label, year, *teams, region="Pacific"):
            return ({"event": label, "region": region}, year,
                    [{"id": player, "team": team} for player, team in teams])

        history = update_players.tier_one_teams([
            season("Challengers", 2021, ("p", "a")),
            season("Masters Copenhagen", 2022, ("p", "b"), region=None),
            season("VCT Pacific League", 2023, ("other", "a"), ("p", "c")),
            season("VCT Pacific Kickoff", 2026, ("other", "d")),
            season("VCT Pacific Stage 2", 2026, ("p", "d"), ("guest", "c")),
        ], {"a": "A", "b": "B", "c": "C", "d": "D"})
        self.assertEqual(history["p"], ["B", "C", "D"])
        self.assertEqual(history["guest"], [])

    def test_main_roles_use_at_least_a_quarter_of_all_maps_across_events(self):
        players, _ = update_players.build_roster(self.config, self.site)
        # Five duelists, two initiators and one sentinel in eight maps.
        self.assertEqual(players[0]["roles"], ["Duelist", "Initiator"])
        self.assertEqual(players[1]["roles"], ["Controller"])

    def test_unknown_flag_is_reported_for_the_correct_player(self):
        stats = "/event/stats/2/"
        self.site[stats] = self.site[stats].replace("flag mod-gb", "flag mod-xx")
        players, warnings = update_players.build_roster(self.config, self.site)
        self.assertEqual([p["country"] for p in players], ["Canada", "Unknown"])
        self.assertEqual(warnings, {"flag xx of New": 1})

    def test_team_tags_follow_canonical_names_and_former_teams(self):
        self.config["events"][-1]["event"] = "Next event Stage 1"
        self.config_path.write_text(json.dumps(self.config), encoding="utf-8")
        update_players.write_roster(self.config_path, self.output, self.site)
        first = self.output.read_text(encoding="utf-8")
        self.assertIn('"First Team": "ABC"', first)
        self.assertIn('"FNATIC": "FNC"', first)

    def test_partner_signings_count_immediately_and_exclude_staff_and_inactive(self):
        def member(number, status=""):
            return f'''<div class="team-roster-item"><a href="/player/{number}/test">
                <div class="team-roster-item-name-alias"><i class="flag mod-us"></i>Player{number}</div>
                <div class="team-roster-item-name-role">{status}</div></a></div>'''

        self.site["/team/99/"] = (
            '<h2 class="wf-title team-header-tag">G2</h2>Current Roster<div>players</div>'
            + member(1) + member(2, "Sub") + member(3, "Inactive") + '<div>staff</div>' + member(4))
        self.site["/player/2/"] = "Total Winnings</div><span>$1,234</span>"
        players = [{"id": "1", "name": "Player1", "teams": ["Old", "DRX"], "tier1Teams": ["DRX"],
                    "regions": ["Pacific"], "winnings": 50}]
        tags = {}
        update_players.add_partners(players, tags, {"Americas": {"99": "G2 Esports"}}, self.site)
        self.assertEqual(tags, {"G2 Esports": "G2"})
        self.assertEqual([p["id"] for p in players], ["1", "2"])
        self.assertEqual(players[0]["teams"], ["Old", "DRX", "G2 Esports"])
        self.assertEqual(players[0]["tier1Teams"], ["DRX", "G2 Esports"])
        self.assertEqual(players[0]["regions"], ["Pacific", "Americas"])
        self.assertEqual(players[1]["teams"], ["G2 Esports"])
        self.assertEqual(players[1]["winnings"], 1234)

    def test_write_roster_uses_latest_event_and_reuses_existing_profiles(self):
        update_players.write_roster(self.config_path, self.output, self.site)
        first = self.output.read_text(encoding="utf-8")
        self.assertIn('window.PLAYERS_AS_OF = "Next event";', first)
        players = update_players.read_roster(self.output)
        self.assertNotIn("photo", players[0])
        self.assertEqual(players[1]["photo"], "https://owcdn.net/img/20.png")
        del self.site["/player/10/"], self.site["/player/20/"]
        update_players.write_roster(self.config_path, self.output, self.site)
        self.assertEqual(self.output.read_text(encoding="utf-8"), first)

    def test_bad_final_event_leaves_previous_output_untouched(self):
        original = 'window.PLAYERS = [{"id":"10","name":"Former","teams":["First Team"]}];'
        self.output.write_text(original, encoding="utf-8")
        for bad in ("", row("missing", "Test", "APK", 1), row(10, "", "APK", 1)):
            with self.subTest(row=bad):
                self.site["/event/stats/2/"] = STAGE + bad
                with self.assertRaisesRegex(ValueError, "Next event: no players"):
                    update_players.write_roster(self.config_path, self.output, self.site)
                self.assertEqual(self.output.read_text(encoding="utf-8"), original)


if __name__ == "__main__":
    unittest.main()
