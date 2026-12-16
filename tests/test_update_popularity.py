"""Run with python -B -m unittest tests.test_update_popularity. All replies are made up."""
import contextlib
import datetime
import io
import json
import os
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlsplit

import update_popularity

KEYS = {"YOUTUBE_API_KEY": "yt-hunter2", "TWITCH_CLIENT_ID": "id-hunter2",
        "TWITCH_CLIENT_SECRET": "tw-hunter2", "X_BEARER_TOKEN": "x-hunter2"}
TODAY = datetime.date.today().isoformat()
VIDEO = "https://www.youtube.com/watch?v=K9yJrZrUoRI"
TWEET = "https://x.com/someone/status/123"
CLIP = "https://clips.twitch.tv/GoodClip-abc"
TIKTOK = "https://www.tiktok.com/@someone/video/9"


def channel(number):
    return f"UC{number:022d}"


def count(**numbers):
    return {**dict.fromkeys(update_popularity.COUNTS), **numbers}


class OpenerTests(unittest.TestCase):
    def test_the_real_opener_never_follows_redirects(self):
        handlers = [handler for handler in update_popularity.OPENER.handlers
                    if isinstance(handler, urllib.request.HTTPRedirectHandler)]
        self.assertEqual([type(handler) for handler in handlers], [update_popularity.NoRedirects])


class FakeWeb:
    """Answers the requests of update_popularity. A reply is a dict, a status, an error or a function."""

    def __init__(self):
        self.requests = []
        self.replies = {
            "/youtube/v3/channels": lambda query: {"items": [
                {"id": name, "statistics": {"subscriberCount": "1200", "hiddenSubscriberCount": False}}
                for name in query["id"][0].split(",")]},
            "/youtube/v3/videos": lambda query: {"items": [
                {"id": name, "statistics": {"viewCount": "900", "likeCount": "0", "commentCount": "7"}}
                for name in query["id"][0].split(",")]},
            "/oauth2/token": {"access_token": "token-hunter2", "expires_in": 5000, "token_type": "bearer"},
            "/helix/users": lambda query: {"data": [
                {"id": f"1{place}", "login": login} for place, login in enumerate(query["login"])]},
            "/helix/channels/followers": {"total": 175429, "data": [], "pagination": {}},
            "/helix/clips": lambda query: {"data": [{"id": name, "view_count": 55} for name in query["id"]]},
            "/2/users/by": lambda query: {"data": [
                {"id": "1", "username": name.upper(), "public_metrics": {"followers_count": 300}}
                for name in query["usernames"][0].split(",")]},
            "/2/tweets": lambda query: {"data": [{"id": name, "public_metrics": {
                "impression_count": 4000, "like_count": 30, "reply_count": 2, "retweet_count": 5,
                "quote_count": 1, "bookmark_count": 0}} for name in query["ids"][0].split(",")]},
        }

    def open(self, request, timeout):
        self.requests.append(request)
        address = urlsplit(request.full_url)
        reply = self.replies[address.path]
        if callable(reply):
            reply = reply(parse_qs(address.query))
        if isinstance(reply, Exception):
            raise reply
        if isinstance(reply, int):
            # A careless server could repeat the key in its answer.
            secrets = " ".join([*KEYS.values(), "token-hunter2"])
            raise urllib.error.HTTPError(
                request.full_url, reply, secrets, {}, io.BytesIO(secrets.encode()))
        return io.BytesIO(reply if isinstance(reply, bytes) else json.dumps(reply).encode())

    def asked(self, path):
        return [parse_qs(urlsplit(request.full_url).query) for request in self.requests
                if urlsplit(request.full_url).path == path]


class PopularityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.output = self.root / "popularity.js"
        self.sources = self.root / "popularity_sources.json"
        (self.root / ".gitignore").write_text("popularity_keys.json\n", encoding="utf-8")
        self.web = FakeWeb()
        for patch in (mock.patch.object(update_popularity, "OPENER", self.web),
                      mock.patch.object(update_popularity, "ROOT", self.root),
                      mock.patch.object(update_popularity.time, "sleep"),
                      mock.patch.dict(os.environ, KEYS, clear=True)):
            patch.start()
            self.addCleanup(patch.stop)
        self.write_sources({"1": {"name": "One", "twitch": "One", "youtube": channel(1), "x": "One"}})

    def write_sources(self, players, clips=None):
        self.sources.write_text(json.dumps({"players": players, "clips": clips or {}}), encoding="utf-8")

    def write_numbers(self, players, clips=None, as_of="2020-01-01"):
        self.output.write_text("// A comment.\nwindow.POPULARITY = " + json.dumps(
            {"asOf": as_of, "players": players, "clips": clips or {}}) + ";\n", encoding="utf-8")

    def numbers(self):
        return update_popularity.read_popularity(self.output)[1]

    def run_script(self, *options):
        """(exit code, everything printed)"""
        shown, code = io.StringIO(), 0
        with contextlib.redirect_stdout(shown), contextlib.redirect_stderr(shown):
            try:
                update_popularity.main(["--sources", str(self.sources), "--output", str(self.output), *options])
            except SystemExit as stop:
                code = stop.code
        self.assertNotIn("hunter2", shown.getvalue())
        for file in self.root.glob("popularity*.js*"):
            if file.name != "popularity_keys.json":
                self.assertNotIn("hunter2", file.read_text(encoding="utf-8"))
        for request in self.web.requests:
            self.assertNotIn("hunter2", request.full_url)
        return code, shown.getvalue()

    def test_reads_every_service_into_a_new_file(self):
        self.write_sources(
            {"1": {"name": "One", "twitch": "One", "youtube": channel(1), "x": "One", "tiktok": "one"}},
            {"1": [VIDEO, TWEET, CLIP, TIKTOK], "2": []})
        code, shown = self.run_script()
        self.assertEqual(code, 0, shown)
        self.assertEqual(self.numbers(), {
            "asOf": TODAY,
            "players": {"1": {"name": "One", "twitch": 175429, "youtube": 1200, "x": 300,
                              "tiktok": None, "instagram": None}},
            "clips": {"1": [
                {"platform": "youtube", "url": VIDEO, **count(views=900, likes=0, comments=7)},
                {"platform": "x", "url": TWEET, **count(views=4000, likes=30, comments=2, reposts=5, saves=0)},
                {"platform": "twitch", "url": CLIP, **count(views=55)},
                {"platform": "tiktok", "url": TIKTOK, **count()},
            ], "2": []},
        })
        text = self.output.read_text(encoding="utf-8")
        self.assertTrue(text.startswith("// Public popularity numbers for the difficulty model. "
                                        "null means unknown, 0 means zero.\nwindow.POPULARITY = {\n  \"asOf\""))
        self.assertTrue(text.endswith("\n};\n"))
        self.assertIn("TikTok and Instagram: enter these by hand", shown)

    def test_keys_travel_in_headers(self):
        self.run_script()
        sent = {urlsplit(request.full_url).path: request for request in self.web.requests}
        self.assertEqual(sent["/youtube/v3/channels"].get_header("X-goog-api-key"), "yt-hunter2")
        self.assertEqual(sent["/2/users/by"].get_header("Authorization"), "Bearer x-hunter2")
        self.assertEqual(sent["/helix/users"].get_header("Authorization"), "Bearer token-hunter2")
        self.assertEqual(sent["/helix/users"].get_header("Client-id"), "id-hunter2")
        self.assertIn(b"client_secret=tw-hunter2", sent["/oauth2/token"].data)
        self.assertIsNone(update_popularity.NoRedirects().redirect_request(None, None, 302, "", {}, ""))

    def test_batches(self):
        self.write_sources({str(n): {"name": f"P{n}", "youtube": channel(n), "x": f"p{n}", "twitch": f"p{n}"}
                            for n in range(120)},
                           {"1": [f"https://youtu.be/{n:011d}" for n in range(51)]})
        code, shown = self.run_script()
        self.assertEqual(code, 0, shown)
        sizes = [len(query["id"][0].split(",")) for query in self.web.asked("/youtube/v3/channels")]
        self.assertEqual(sizes, [50, 50, 20])
        self.assertEqual({query["maxResults"][0] for query in self.web.asked("/youtube/v3/channels")}, {"50"})
        self.assertEqual(len(self.web.asked("/youtube/v3/videos")), 2)
        self.assertEqual([len(query["login"]) for query in self.web.asked("/helix/users")], [100, 20])
        self.assertEqual(len(self.web.asked("/2/users/by")), 2)
        self.assertEqual(len(self.web.asked("/oauth2/token")), 1)
        self.assertIn("X accounts: read 120 of 120, for about $1.20", shown)
        self.assertTrue(all(player["youtube"] == 1200 for player in self.numbers()["players"].values()))

    def test_merge_keeps_what_was_not_read(self):
        by_hand = {"platform": "tiktok", "url": TIKTOK, **count(views=10, shares=3)}
        self.write_numbers({
            "1": {"name": "Old", "twitch": 5, "youtube": 6, "x": 7, "tiktok": 8, "instagram": 9},
            "2": {"name": "Two", "twitch": 1, "youtube": None, "x": None, "tiktok": 2, "instagram": None},
        }, {"1": [{"platform": "youtube", "url": VIDEO, **count(views=1, likes=44, saves=3)}], "3": [by_hand]})
        self.write_sources({"1": {"name": "One", "youtube": channel(1), "twitch": "one"}}, {"1": [VIDEO]})
        self.web.replies["/youtube/v3/videos"] = {"items": [  # likes hidden, comments off
            {"id": "K9yJrZrUoRI", "statistics": {"viewCount": "900"}}]}
        self.web.replies["/helix/users"] = {"data": []}
        code, shown = self.run_script()
        self.assertEqual(code, 0, shown)
        self.assertIn("Not found or not public, so the old numbers stay: One", shown)
        numbers = self.numbers()
        self.assertEqual(numbers["players"], {
            "1": {"name": "One", "twitch": 5, "youtube": 1200, "x": 7, "tiktok": 8, "instagram": 9},
            "2": {"name": "Two", "twitch": 1, "youtube": None, "x": None, "tiktok": 2, "instagram": None},
        })
        self.assertEqual(numbers["clips"], {
            "1": [{"platform": "youtube", "url": VIDEO, **count(views=900, likes=44, saves=3)}], "3": [by_hand]})
        self.assertTrue(self.output.read_text(encoding="utf-8").startswith("// A comment.\n"))

    def test_hidden_subscribers_are_unknown_and_not_zero(self):
        self.web.replies["/youtube/v3/channels"] = {"items": [
            {"id": channel(1), "statistics": {"subscriberCount": "0", "hiddenSubscriberCount": True}}]}
        self.run_script("--only", "youtube")
        self.assertIsNone(self.numbers()["players"]["1"]["youtube"])
        self.write_numbers({"1": {"name": "One", "youtube": 6}})
        self.run_script("--only", "youtube")
        self.assertEqual(self.numbers()["players"]["1"]["youtube"], 6)
        self.assertEqual(self.numbers()["asOf"], "2020-01-01")

    def test_x_posts_without_a_view_count(self):
        self.write_sources({}, {"1": [TWEET]})
        self.web.replies["/2/tweets"] = {"data": [{"id": "123", "public_metrics": {
            "impression_count": 0, "like_count": 0, "reply_count": 1, "repost_count": 8}}]}
        self.run_script()
        self.assertEqual(self.numbers()["clips"]["1"], [
            {"platform": "x", "url": TWEET, **count(likes=0, comments=1, reposts=8)}])

    def test_missing_keys_skip_a_service_with_one_line(self):
        self.write_sources({"1": {"name": "One", "twitch": "one", "youtube": channel(1), "x": "one"}},
                           {"1": [TWEET]})
        self.write_numbers({"1": {"name": "One", "twitch": 5, "youtube": 6, "x": 7}})
        for name in ("TWITCH_CLIENT_SECRET", "X_BEARER_TOKEN"):
            del os.environ[name]
        code, shown = self.run_script()
        self.assertEqual(code, 0, shown)
        self.assertEqual([line for line in shown.splitlines() if "skipped" in line], [
            "Twitch: skipped. Set TWITCH_CLIENT_SECRET to read it. Its old numbers stay.",
            "X: skipped. Set X_BEARER_TOKEN to read it. Its old numbers stay."])
        player = self.numbers()["players"]["1"]
        self.assertEqual([player["twitch"], player["youtube"], player["x"]], [5, 1200, 7])
        self.assertEqual({urlsplit(request.full_url).hostname for request in self.web.requests},
                         {"youtube.googleapis.com"})

    def test_failed_requests_keep_old_numbers_and_other_services(self):
        for failure in (400, 401, 403, 429, 500, 302, urllib.error.URLError("x-hunter2"),
                        TimeoutError("x-hunter2"), ValueError("Invalid header value b'x-hunter2'"),
                        b"<html>x-hunter2", b"[1]"):
            with self.subTest(failure=failure):
                self.write_numbers({"1": {"name": "One", "twitch": 5, "youtube": 6, "x": 7}})
                self.web.replies["/youtube/v3/channels"] = self.web.replies["/oauth2/token"] = failure
                code, shown = self.run_script()
                self.assertEqual(code, 1)
                self.assertIn("YouTube accounts: ", shown)
                player = self.numbers()["players"]["1"]
                self.assertEqual([player["twitch"], player["youtube"], player["x"]], [5, 6, 300])
        self.web.replies["/2/users/by"] = 402
        self.assertIn("There are no credits left", self.run_script("--only", "x")[1])

    def test_a_later_batch_can_fail(self):
        self.write_sources({str(n): {"name": f"P{n}", "youtube": channel(n)} for n in range(60)})
        reply, replies = self.web.replies["/youtube/v3/channels"], iter([None, 500])
        self.web.replies["/youtube/v3/channels"] = lambda query: next(replies) or reply(query)
        code, shown = self.run_script()
        self.assertEqual(code, 1)
        self.assertIn("read 50 of 60", shown)
        self.assertEqual([player["youtube"] for player in self.numbers()["players"].values()],
                         [1200] * 50 + [None] * 10)

    def test_failed_followers_do_not_stop_clips(self):
        self.write_sources({"1": {"name": "One", "twitch": "one"}}, {"1": [CLIP]})
        self.web.replies["/helix/channels/followers"] = 401
        self.assertEqual(self.run_script()[0], 1)
        self.assertEqual(self.numbers()["clips"]["1"][0]["views"], 55)

    def test_file_is_untouched_after_a_failure(self):
        good = 'window.POPULARITY = {"asOf": "2020-01-01", "players": {}, "clips": {}};\n'
        twice = '{"1": {"tiktok": 777}, "1": {"tiktok": null}}'
        for text in (good.replace("{}", '{"1": {"tiktok": 175,429}}', 1), good.replace("{}", twice, 1),
                     "// " + good, "window.POPULARITY = null;", "x"):
            with self.subTest(text=text):
                self.output.write_text(text, encoding="utf-8")
                code, shown = self.run_script()
                self.assertEqual(code, 1)
                self.assertIn("popularity.js: ", shown)
                self.assertEqual(self.output.read_text(encoding="utf-8"), text)
        self.output.write_text(good, encoding="utf-8")
        with mock.patch.object(update_popularity.os, "replace", side_effect=PermissionError("in use")):
            code, shown = self.run_script()
        self.assertEqual((code, self.output.read_text(encoding="utf-8")), (1, good))
        self.assertIn("in use", shown)
        self.assertEqual(sorted(file.name for file in self.root.iterdir()),
                         [".gitignore", "popularity.js", "popularity_sources.json"])

    def test_a_commented_out_copy_is_ignored(self):
        self.write_numbers({"1": {"name": "One", "tiktok": 8}})
        text = '// window.POPULARITY = {"players": {}};\n' + self.output.read_text(encoding="utf-8")
        self.output.write_text(text, encoding="utf-8")
        self.run_script()
        self.assertEqual(self.numbers()["players"]["1"]["tiktok"], 8)
        self.assertTrue(self.output.read_text(encoding="utf-8").startswith('// window.POPULARITY = {"players": {}};\n'))

    def test_an_odd_reply_keeps_what_the_other_services_read(self):
        for reply in ({"data": None}, {"data": [5]}, {"data": [{"username": "one", "public_metrics": {
                "followers_count": "x-hunter2"}}]}, {"data": [{"username": "one", "public_metrics": {
                    "followers_count": ["x-hunter2"]}}]}):
            with self.subTest(reply=reply):
                self.write_numbers({"1": {"name": "One", "twitch": 5, "youtube": 6, "x": 7}})
                self.web.replies["/2/users/by"] = reply
                code, shown = self.run_script()
                self.assertEqual(code, 1)
                self.assertIn("X accounts: ", shown)
                player = self.numbers()["players"]["1"]
                self.assertEqual([player["twitch"], player["youtube"], player["x"]], [175429, 1200, 7])

    def test_nothing_new_leaves_the_file_alone(self):
        self.run_script()
        before = self.output.stat().st_mtime_ns
        os.environ.clear()
        self.assertIn("Nothing new", self.run_script()[1])
        self.assertEqual(self.output.stat().st_mtime_ns, before)

    def test_bad_sources_are_explained(self):
        for player, clips, hint in (
                ({"youtube": "@one"}, {}, "Use the channel ID"),
                ({"x": "https://x.com/one"}, {}, "Use only the name"),
                ({"twich": "one"}, {}, "unknown platform 'twich'"),
                ({}, {"1": ["https://example.com/1"]}, "Not a link to a")):
            with self.subTest(hint=hint):
                self.write_sources({"1": player}, clips)
                code, shown = self.run_script()
                self.assertEqual(code, 1)
                self.assertIn(hint, shown)
        twice = '{"players": {"1": {"name": "One"}, "1": {"name": "Two"}}, "clips": {}}'
        self.sources.write_text(twice, encoding="utf-8")
        self.assertIn('"1" is listed twice', self.run_script()[1])
        self.assertEqual(self.sources.read_text(encoding="utf-8"), twice)
        self.sources.write_text("{", encoding="utf-8")
        self.assertIn("popularity_sources.json: ", self.run_script()[1])
        self.sources.write_text("[]", encoding="utf-8")
        self.assertIn("should look like", self.run_script()[1])
        self.assertFalse(self.web.requests)

    def test_keys_file(self):
        path = self.root / "popularity_keys.json"
        path.write_text(json.dumps({"YOUTUBE_API_KEY": "file-hunter2\n", "X_BEARER_TOKEN": "file-hunter2"}),
                        encoding="utf-8")
        del os.environ["YOUTUBE_API_KEY"]
        self.assertNotIn("Warning", self.run_script()[1])
        self.assertEqual(update_popularity.read_keys(path), {**KEYS, "YOUTUBE_API_KEY": "file-hunter2"})
        (self.root / ".gitignore").write_text("*.mp4\n", encoding="utf-8")
        self.assertIn("Warning: add popularity_keys.json to .gitignore", self.run_script()[1])
        path.write_text('{"YOUTUBE_API_KEY": "broken-hunter2', encoding="utf-8")
        self.assertIn("popularity_keys.json is not valid JSON", self.run_script()[1])
        path.write_text('{"YOUTUBE_API_KEY": "two-hunter2\\nlines"}', encoding="utf-8")
        self.assertIn("YOUTUBE_API_KEY has a space or an odd character", self.run_script()[1])

    def test_links_to_posts(self):
        for link, post in {
                "https://youtu.be/K9yJrZrUoRI?t=5": ("youtube", "K9yJrZrUoRI"),
                "https://www.youtube.com/watch?list=A&v=K9yJrZrUoRI&t=5": ("youtube", "K9yJrZrUoRI"),
                "https://m.youtube.com/shorts/K9yJrZrUoRI": ("youtube", "K9yJrZrUoRI"),
                "https://www.twitch.tv/vct/clip/GoodClip-abc?x=1": ("twitch", "GoodClip-abc"),
                "https://twitter.com/a/status/123?s=20": ("x", "123"),
                "https://www.instagram.com/reel/abc/?igsh=1": ("instagram", "reel/abc"),
                TIKTOK + "?lang=en": ("tiktok", "@someone/video/9"), TIKTOK: ("tiktok", "@someone/video/9")}.items():
            self.assertEqual(update_popularity.find_post(link), post)

    def test_another_link_to_the_same_post_is_not_a_new_post(self):
        old = {"platform": "x", "url": "https://twitter.com/someone/status/123", **count(shares=44)}
        self.write_numbers({}, {"1": [{"platform": "x", "url": "typed by hand"}, {"platform": "x"}, old]})
        self.write_sources({}, {"1": [TWEET + "?s=20"]})
        code, shown = self.run_script()
        self.assertEqual(code, 0, shown)
        posts = self.numbers()["clips"]["1"]
        self.assertEqual(len(posts), 3)
        self.assertEqual((posts[2]["url"], posts[2]["views"], posts[2]["shares"]), (old["url"], 4000, 44))

    def discover(self, page, *ids):
        site = mock.Mock(**{"get.return_value": page})
        with mock.patch.object(update_popularity, "Site", return_value=site):
            code, shown = self.run_script("--discover", *ids)
        return code, shown, json.loads(self.sources.read_text(encoding="utf-8"))["players"]

    def test_discover(self):
        page = """<a href="https://x.com/header">
            <div class="player-header"><h1 class="wf-title" style="margin-top: 10px;">
                Tom &amp; Co    </h1>
              <a style="display: block;" href="https://twitter.com/Tom_Co" target="_blank">@Tom_Co</a>
              <a href="https://www.twitch.tv/TomCo/" target="_blank">twitch.tv/TomCo</a>
              <a href="https://x.com/">@</a> <a href="https://example.com/x.com/fake">site</a>
            </div><div class="wf-nav"></div>
            <a href="https://www.instagram.com/vlr">footer</a> <a href="https://twitter.com/vlrdotgg">"""
        code, shown, players = self.discover(page, "77")
        self.assertEqual(code, 0, shown)
        self.assertEqual(players["77"], {"name": "Tom & Co", "twitch": "TomCo", "x": "Tom_Co"})
        self.assertIn("Tom & Co: added x Tom_Co, twitch TomCo", shown)
        self.assertFalse(self.web.requests)

        code, shown, players = self.discover(page, "1")  # already listed
        self.assertEqual(players["1"], {"name": "One", "twitch": "One", "youtube": channel(1), "x": "One"})
        self.assertIn("VLR.gg lists x Tom_Co, but One was already there and stays", shown)

    def test_discover_without_a_player_page(self):
        before = self.sources.read_bytes()
        code, shown, _ = self.discover('<a href="https://twitter.com/vlrdotgg">', "77")
        self.assertEqual((code, self.sources.read_bytes()), (1, before))
        self.assertIn("VLR player 77: not a player page", shown)
        self.assertEqual(self.discover("", "wo0t")[0], 2)


if __name__ == "__main__":
    unittest.main()
