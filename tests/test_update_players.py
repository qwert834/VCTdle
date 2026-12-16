"""Run with python -m unittest discover -s tests. All inputs are local."""
import json
import tempfile
import unittest
from pathlib import Path

import update_players


def row(profile, name, tag, *agents, flag="ca"):
    images = "".join(f'<img src="/img/vlr/game/agents/{agent}.png">' for agent in agents)
    return f"""
        <tr class="mod-entry"><td class="mod-player">
          <a href="/player/{profile}/player">
            <i class="flag mod-{flag}"></i>
            <div class="st-pl-name mod-show">{name}</div>
            <div class="st-pl-country">{tag}</div>
          </a></td><td>{images}</td></tr>"""


class RosterTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.config = self.root / "events.json"
        self.output = self.root / "players.js"
        self.early = self.root / "early.html"
        self.late = self.root / "late.html"
        self.config.write_text(json.dumps({
            "asOf": "Test 2021–25",
            "events": [
                {"event": "Test 2021", "regions": {"ABC": "Pacific"},
                 "teams": {"ABC": "First Team"}, "file": self.early.name},
                {"event": "VCT 2025 EMEA Stage 1", "region": "EMEA", "file": self.late.name},
            ],
        }), encoding="utf-8")
        self.early.write_text('<tr><th class="mod-player">Player</th></tr>'
                              + row(10, "Former", "ABC", "jett", "raze", "omen"), encoding="utf-8")
        self.late.write_text(row(10, "New", "APK", "sova"), encoding="utf-8")

    def test_stable_id_transfer_alias_and_multiple_roles(self):
        update_players.write_roster(self.config, self.output)
        script = self.output.read_text(encoding="utf-8")
        label = script.split("window.PLAYERS_AS_OF = ")[1].split(";")[0]
        self.assertEqual(json.loads(label), "Test 2021–25")
        players = json.loads(script.split("window.PLAYERS = ")[1].strip().rstrip(";"))
        self.assertEqual(players, [{
            "id": "10", "name": "New", "aliases": ["Former"], "team": "Apeks",
            "region": "EMEA", "country": "Canada", "role": "Initiator",
            "history": [
                {"team": "First Team", "region": "Pacific", "country": "Canada",
                 "event": "Test 2021", "roles": ["Duelist", "Controller"]},
                {"team": "Apeks", "region": "EMEA", "country": "Canada",
                 "event": "VCT 2025 EMEA Stage 1", "roles": ["Initiator"]},
            ],
        }])

    def test_duplicate_rows_merge_but_namesakes_do_not(self):
        self.late.write_text(
            row(10, "New", "APK", "sova") + row(10, "New", "APK", "fade", "cypher")
            + row(20, "New", "FNC", "jett"), encoding="utf-8")
        _, players, warnings = update_players.build_roster(self.config)
        self.assertEqual([p["id"] for p in players], ["10", "20"])
        self.assertEqual(len(players[0]["history"]), 2)
        self.assertEqual(players[0]["history"][-1]["roles"], ["Initiator", "Sentinel"])
        self.assertFalse(warnings)

    def test_unmapped_agents_and_flags_are_reported(self):
        self.late.write_text(row(10, "Other", "XYZ", "unmapped", flag="xx"), encoding="utf-8")
        _, players, warnings = update_players.build_roster(self.config)
        self.assertEqual(players[0]["history"][-1]["roles"], [])
        self.assertEqual(players[0]["role"], "Unknown")
        self.assertEqual(players[0]["country"], "Unknown")
        self.assertEqual(warnings, {"agent unmapped": 1, "flag xx": 1, "team XYZ": 1})

    def test_bad_final_event_leaves_previous_output_untouched(self):
        self.output.write_text("existing", encoding="utf-8")
        for page in ("<p>No data</p>", row("missing", "Test", "APK", "jett")):
            with self.subTest(page=page):
                self.late.write_text(page, encoding="utf-8")
                with self.assertRaises(ValueError):
                    update_players.write_roster(self.config, self.output)
                self.assertEqual(self.output.read_text(encoding="utf-8"), "existing")


if __name__ == "__main__":
    unittest.main()
