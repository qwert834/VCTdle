"""Refresh popularity.js, the public numbers behind the difficulty model.

popularity_sources.json lists what to look up.
  players  VLR id: the player's name, and their account on each platform. That is the last part
           of the profile's address. For YouTube it is the channel ID, which starts with UC:
           on the channel page, open the description, then Share channel, Copy channel ID.
  clips    puzzle id: links to posts of that clip on YouTube, Twitch, X, TikTok or Instagram.

To add a player, use --discover with the number in the address of their VLR.gg page. It adds the
accounts listed there. Then run this script without options to read the numbers.

Every service needs its own key. Set it as an environment variable, or put it in a file named
popularity_keys.json next to this script, as {"YOUTUBE_API_KEY": "your key"}. List that file in
.gitignore and never share it. A service without a key is skipped.
  YouTube  YOUTUBE_API_KEY                          free
  Twitch   TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET   free
  X        X_BEARER_TOKEN                           about $0.01 per account and $0.005 per post

The numbers of TikTok and Instagram are entered by hand: run this once, then replace null in
popularity.js. A number only changes when a newer one is read, so they survive every refresh.

Before you publish popularity.js, read the rules of each API. Without permission, YouTube lets you
keep its numbers for 30 days and not turn them into new metrics. Twitch lets you keep its numbers
for 24 hours and not pass them on.
"""
import argparse
import copy
import datetime
import http.client
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from update_players import Site, first

ROOT = Path(__file__).resolve().parent
HEADER = ("// Public popularity numbers for the difficulty model. null means unknown, 0 means zero.\n"
          "window.POPULARITY = ")
COUNTS = ("views", "likes", "comments", "reposts", "shares", "saves")

# The start of a profile's address, and what an account name looks like.
ACCOUNTS = {
    "twitch": (r"twitch\.tv/", r"\w{1,25}"),
    "youtube": (r"youtube\.com/channel/", r"UC[\w-]{22}"),
    "x": (r"(?:x|twitter)\.com/", r"\w{1,20}"),
    "tiktok": (r"tiktok\.com/@", r"[\w.]{1,24}"),
    "instagram": (r"instagram\.com/", r"[\w.]{1,30}"),
}
POSTS = {
    "twitch": r"(?:clips\.twitch\.tv/|twitch\.tv/\w+/clip/)([\w-]+)",
    "youtube": r"(?:youtube\.com/(?:watch\?(?:.*&)?v=|shorts/|live/)|youtu\.be/)([\w-]{11})(?![\w-])",
    "x": r"(?:x|twitter)\.com/\w+/status/(\d+)",
    "tiktok": r"(?:v[mt]\.)?tiktok\.com/([^?#]+?)/?(?:[?#]|$)",
    "instagram": r"instagram\.com/([^?#]+?)/?(?:[?#]|$)",
}


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """Following a redirect would send the key to another address."""

    def redirect_request(self, *_):
        return None


OPENER = urllib.request.build_opener(NoRedirects)


class Service:
    """One API. Keys travel in headers or a form, never in an address."""
    headers, hints, prices = {}, {}, {}

    def ask(self, url, query=(), form=None):
        """The reply as a dict. Errors leave out what was sent and received, as that can hold a key."""
        host = urlsplit(url).hostname
        request = urllib.request.Request(
            url + "?" * bool(query) + urlencode(query), urlencode(form).encode() if form else None,
            {"User-Agent": "popularity-updater", **self.headers})
        try:
            with OPENER.open(request, timeout=30) as reply:
                return dict(json.load(reply))
        except urllib.error.HTTPError as error:
            error.close()
            hint = self.hints.get(error.code) or (
                "Too many requests. Wait 15 minutes and run this again." if error.code == 429 else
                f"Check {' and '.join(self.needs)}." if error.code < 500 else
                "The service has a problem. Run this again later.")
            raise ValueError(f"{host} answered with error {error.code}. {hint}") from None
        except (OSError, http.client.HTTPException):
            raise ValueError(f"could not reach {host}. Check your internet connection.") from None
        except (TypeError, ValueError):
            raise ValueError(f"could not read the reply of {host}. Run this again later.") from None


class YouTube(Service):
    name, needs = "YouTube", ("YOUTUBE_API_KEY",)
    hints = {403: "Enable YouTube Data API v3 in the key's Google Cloud project and check the key's "
                  "restrictions. If it worked earlier today, the daily quota is used up until "
                  "midnight Pacific Time."}

    def __init__(self, keys):
        self.headers = {"X-goog-api-key": keys["YOUTUBE_API_KEY"]}

    def statistics(self, kind, ids):
        for some in batches(ids, 50):
            # Without maxResults, only five channels come back.
            query = {"part": "statistics", "id": ",".join(some), "maxResults": 50}
            reply = self.ask(f"https://youtube.googleapis.com/youtube/v3/{kind}", query)
            for item in reply.get("items", []):
                yield item["id"], item.get("statistics", {})

    def accounts(self, ids):
        for channel, stats in self.statistics("channels", ids):
            hidden = stats.get("hiddenSubscriberCount")
            yield channel, {"youtube": None if hidden else whole(stats.get("subscriberCount"))}

    def posts(self, ids):
        for video, stats in self.statistics("videos", ids):
            yield video, {"views": whole(stats.get("viewCount")), "likes": whole(stats.get("likeCount")),
                          "comments": whole(stats.get("commentCount"))}


class Twitch(Service):
    name, needs = "Twitch", ("TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET")

    def __init__(self, keys):
        token = self.ask("https://id.twitch.tv/oauth2/token", form={
            "client_id": keys["TWITCH_CLIENT_ID"], "client_secret": keys["TWITCH_CLIENT_SECRET"],
            "grant_type": "client_credentials"}).get("access_token")
        self.headers = {"Authorization": f"Bearer {token}", "Client-Id": keys["TWITCH_CLIENT_ID"]}

    def accounts(self, logins):
        for some in batches(logins, 100):
            users = self.ask("https://api.twitch.tv/helix/users", [("login", login) for login in some])
            for user in users.get("data", []):
                time.sleep(0.1)  # Twitch allows 800 requests a minute.
                followers = self.ask("https://api.twitch.tv/helix/channels/followers",
                                     {"broadcaster_id": user["id"], "first": 1})
                yield user["login"].lower(), {"twitch": whole(followers.get("total"))}

    def posts(self, ids):
        for some in batches(ids, 100):
            clips = self.ask("https://api.twitch.tv/helix/clips", [("id", clip) for clip in some])
            for clip in clips.get("data", []):
                yield clip["id"], {"views": whole(clip.get("view_count"))}


class X(Service):
    name, needs = "X", ("X_BEARER_TOKEN",)
    prices = {"accounts": 0.010, "posts": 0.005}  # dollars each, December 2026
    hints = {402: "There are no credits left. Buy some at https://console.x.com."}

    def __init__(self, keys):
        self.headers = {"Authorization": f"Bearer {keys['X_BEARER_TOKEN']}"}

    def accounts(self, names):
        for some in batches(names, 100):
            query = {"usernames": ",".join(some), "user.fields": "public_metrics"}
            for user in self.ask("https://api.x.com/2/users/by", query).get("data", []):
                followers = user.get("public_metrics", {}).get("followers_count")
                yield user["username"].lower(), {"x": whole(followers)}

    def posts(self, ids):
        for some in batches(ids, 100):
            query = {"ids": ",".join(some), "tweet.fields": "public_metrics"}
            for post in self.ask("https://api.x.com/2/tweets", query).get("data", []):
                stats = post.get("public_metrics", {})
                yield post["id"], {
                    # Posts from before X counted views have 0, which means unknown.
                    "views": whole(stats.get("impression_count")) or None,
                    "likes": whole(stats.get("like_count")),
                    "comments": whole(stats.get("reply_count")),
                    # X's own documentation uses both names.
                    "reposts": whole(stats.get("retweet_count", stats.get("repost_count"))),
                    "saves": whole(stats.get("bookmark_count")),
                }


SERVICES = {"youtube": YouTube, "twitch": Twitch, "x": X}


def batches(items, size):
    return [items[start:start + size] for start in range(0, len(items), size)]


def whole(value):
    """YouTube sends its numbers as text."""
    try:
        return None if value is None else int(value)
    except (TypeError, ValueError):
        raise ValueError("the reply has something else where a number belongs.") from None


def read_keys(path):
    """{name: key} from the environment and the keys file. Errors name a key, but never show it."""
    saved = {}
    if path.exists():
        try:
            saved = json.loads(path.read_text(encoding="utf-8-sig"))
        except ValueError:
            saved = None
        if not isinstance(saved, dict):
            raise ValueError(f'{path.name} is not valid JSON. It should look like '
                             '{"YOUTUBE_API_KEY": "your key"}, with commas between keys')
        ignore = path.with_name(".gitignore")
        if not ignore.exists() or path.stem not in ignore.read_text(encoding="utf-8"):
            print(f"Warning: add {path.name} to .gitignore before you commit, or your keys become public.")
    keys = {}
    for name in (name for service in SERVICES.values() for name in service.needs):
        key = str(os.environ.get(name) or saved.get(name) or "").strip()
        if not re.fullmatch(r"[!-~]*", key):
            raise ValueError(f"{name} has a space or an odd character in it. Copy the key again")
        if key:
            keys[name] = key
    return keys


def find_post(link):
    """(platform, id) of a link to a post."""
    for platform, pattern in POSTS.items():
        found = re.match(r"https?://(?:www\.|m\.|mobile\.)?" + pattern, link, re.A)
        if found:
            return platform, found.group(1)
    raise ValueError(f"Not a link to a YouTube, Twitch, X, TikTok or Instagram post: {link}")


def is_post(entry, post):
    """One post can have several links, such as youtu.be and youtube.com."""
    try:
        return find_post(entry.get("url") or "") == post
    except ValueError:  # a link typed into popularity.js
        return False


def no_repeats(pairs):
    """Python keeps only the last of two entries with the same name, which would lose the other one."""
    found = dict(pairs)
    if len(found) < len(pairs):
        names = [name for name, _ in pairs]
        twice = next(name for name in names if names.count(name) > 1)
        raise ValueError(f'"{twice}" is listed twice. Remove one of them')
    return found


def read_data(path, name):
    """The data of a script that sets window.<name>, with the text before and after it."""
    text = path.read_text(encoding="utf-8-sig")
    start = re.search(rf"^window\.{name}\s*=\s*", text, re.M)  # at the start of a line, so not in a comment
    if not start:
        raise ValueError(f"{path.name}: no line starts with window.{name} =")
    try:
        data, end = json.JSONDecoder(object_pairs_hook=no_repeats).raw_decode(text, start.end())
        if not isinstance(data, dict):
            raise ValueError(f"window.{name} should start with {{")
    except ValueError as error:
        raise ValueError(f"{path.name}: {error}") from None
    return text[:start.end()], data, text[end:]


def read_sources(path):
    try:
        sources = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=no_repeats)
        for number, player in sources["players"].items():
            for platform, account in player.items():
                if platform == "name" or not account:
                    continue
                if platform not in ACCOUNTS:
                    raise ValueError(f"player {number} has an unknown platform {platform!r}")
                if not re.fullmatch(ACCOUNTS[platform][1], account, re.A):
                    raise ValueError(f"player {number} has the {platform} account {account!r}. " + (
                        "Use the channel ID, which starts with UC" if platform == "youtube" else
                        "Use only the name, without @ or the rest of the address"))
        for link in (link for links in sources["clips"].values() for link in links):
            find_post(link)
    except (AttributeError, KeyError, TypeError):
        raise ValueError(f'{path.name} should look like {{"players": {{"21328": {{"name": "Wo0t", '
                         '"twitch": "wootvl"}}, "clips": {"2": ["https://..."]}}') from None
    except ValueError as error:
        raise ValueError(f"{path.name}: {error}") from None
    return sources


def read_popularity(path):
    """The numbers in popularity.js, with the text before and after them."""
    if not path.exists():
        return HEADER, {"asOf": datetime.date.today().isoformat(), "players": {}, "clips": {}}, ";\n"
    try:
        return read_data(path, "POPULARITY")
    except ValueError as error:
        raise ValueError(f"{error}. Write numbers without commas or quotes, and null when unknown") from None


def save(path, text):
    """Swap in the finished file, so that a failure never leaves half of one."""
    part = path.with_name(path.name + ".part")
    try:
        part.write_bytes(text.encode("utf-8"))
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)


def prepare(sources, numbers):
    """Make room for every source, and list {(platform, kind): [(id, entry, label)]} to look up."""
    wanted = defaultdict(list)
    players, clips = numbers.setdefault("players", {}), numbers.setdefault("clips", {})
    for number, player in sources["players"].items():
        entry = players[number] = {"name": "", **dict.fromkeys(ACCOUNTS), **players.get(number, {})}
        entry["name"] = player.get("name") or entry["name"]
        for platform in ACCOUNTS:
            account = player.get(platform)
            if account:
                account = account if platform == "youtube" else account.lower()
                wanted[platform, "accounts"].append((account, entry, entry["name"] or number))
    for puzzle, links in sources["clips"].items():
        entries = clips.setdefault(puzzle, [])
        for link in dict.fromkeys(links):
            platform, post = find_post(link)
            entry = next((entry for entry in entries if is_post(entry, (platform, post))), None)
            if entry is None:
                entry = {"platform": platform, "url": link, **dict.fromkeys(COUNTS)}
                entries.append(entry)
            wanted[platform, "posts"].append((post, entry, link))
    return wanted


def refresh(sources, output, keys, only=SERVICES):
    """Read what can be read and keep the other numbers. Returns whether every lookup worked."""
    before, old, after = read_popularity(output)
    numbers = copy.deepcopy(old)
    wanted = prepare(sources, numbers)
    worked = True
    for platform in (platform for platform in SERVICES if platform in only):
        service, api = SERVICES[platform], None
        kinds = [kind for kind in ("accounts", "posts") if wanted[platform, kind]]
        missing = [name for name in service.needs if name not in keys]
        if kinds and missing:
            print(f"{service.name}: skipped. Set {' and '.join(missing)} to read it. Its old numbers stay.")
            continue
        for kind in kinds:
            targets, found, failed = wanted[platform, kind], {}, False
            try:
                api = api or service(keys)
                for key, counts in getattr(api, kind)(list(dict.fromkeys(key for key, *_ in targets))):
                    found[key] = {name: count for name, count in counts.items() if count is not None}
            except (AttributeError, KeyError, TypeError, ValueError) as error:
                # Only a ValueError has a message of ours. The others can quote the reply.
                why = error if type(error) is ValueError else "could not understand the reply."
                print(f"{service.name} {kind}: {why} The numbers it did not read stay.")
                worked, failed = False, True
            unread = [label for key, _, label in targets if not found.get(key)]
            for key, entry, _ in targets:
                entry.update(found.get(key, {}))
            if any(found.values()):
                numbers["asOf"] = datetime.date.today().isoformat()
            price = service.prices.get(kind, 0) * len(found)
            print(f"{service.name} {kind}: read {len(targets) - len(unread)} of {len(targets)}"
                  + f", for about ${price:.2f}" * bool(price))
            if unread and not failed:
                print(f"  Not found or not public, so the old numbers stay: {', '.join(unread)}")
    if any(wanted[platform, kind] for platform in ("tiktok", "instagram") for kind in ("accounts", "posts")):
        print(f"TikTok and Instagram: enter these by hand in {output.name}. They are kept.")
    if numbers == old and output.exists():
        print(f"Nothing new, so {output.name} is unchanged")
    else:
        save(output, before + json.dumps(numbers, ensure_ascii=False, indent=2) + after)
        print(f"Saved {output}")
    return worked


def discover(number, sources, site):
    """Add a player with the accounts on their VLR.gg page. Accounts already listed stay."""
    page = site.get(f"/player/{number}/")
    header = first(r'class="player-header"(.*?)class="wf-nav"', page)
    if not header:
        raise ValueError(f"VLR player {number}: not a player page")
    player = {"name": first(r"<h1\b[^>]*>(.*?)</h1>", header), **sources["players"].get(number, {})}
    found = {}
    for link in re.findall(r'href="([^"]+)"', header):
        for platform, (address, account) in ACCOUNTS.items():
            match = re.fullmatch(rf"https?://(?:www\.)?{address}({account})/?(?:\?.*)?", link, re.A | re.I)
            if match:
                found.setdefault(platform, match.group(1))
    added = {platform: account for platform, account in found.items() if not player.get(platform)}
    player.update(added)
    sources["players"][number] = {key: player[key] for key in ("name", *ACCOUNTS) if key in player}
    print(f"{player['name']}: " + (
        "added " + ", ".join(f"{platform} {account}" for platform, account in added.items()) if added else
        "no new accounts on VLR.gg"))
    for platform, account in found.items():
        if account.lower() != player[platform].lower():
            print(f"  VLR.gg lists {platform} {account}, but {player[platform]} was already there and stays")


def vlr_id(text):
    if not re.fullmatch(r"\d+", text, re.A):
        raise argparse.ArgumentTypeError(
            f"{text!r} is not a VLR id. Use the number in the address, as in vlr.gg/player/21328/wo0t")
    return text


def main(arguments=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--discover", type=vlr_id, nargs="+", metavar="VLR_ID",
                        help="add players with the accounts on their VLR.gg page, and read no numbers")
    parser.add_argument("--only", choices=SERVICES, nargs="+", default=list(SERVICES),
                        help="read only these services, for example to save X credits")
    parser.add_argument("--sources", type=Path, default=ROOT / "popularity_sources.json")
    parser.add_argument("--output", type=Path, default=ROOT / "popularity.js")
    args = parser.parse_args(arguments)
    try:
        sources = read_sources(args.sources)
        if args.discover:
            site = Site()
            for number in args.discover:
                discover(number, sources, site)
                save(args.sources, json.dumps(sources, ensure_ascii=False, indent=2) + "\n")
        elif not refresh(sources, args.output, read_keys(ROOT / "popularity_keys.json"), args.only):
            parser.exit(1, "Some lookups failed. Fix the problems above and run this again.\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="replace")  # Some Windows consoles cannot show every name.
    main()
