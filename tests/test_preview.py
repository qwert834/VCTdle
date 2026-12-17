import unittest
from play import preview_file


class PreviewAssets(unittest.TestCase):
    def test_game_and_editor(self):
        self.assertEqual(preview_file("/").name, "index.html")
        self.assertEqual(preview_file("/saves.js?v=1").name, "saves.js")
        self.assertEqual(preview_file("/prepare.html").name, "prepare.html")
        self.assertEqual(preview_file("/stills/1.jpg").name, "1.jpg")

    def test_private_files_stay_out(self):
        for path in ("/worker.js", "/tests/rules.test.js", "/saved-puzzles/puzzles.js",
                     "/.git/config", "/clip-drafts.json", "/VCTdle/index.html"):
            with self.subTest(path=path):
                self.assertIsNone(preview_file(path))
