// Which public names are too offensive for the leaderboard. It catches the obvious ones, with common ways to
// disguise them. For anything it misses, the README says how to take a player off the leaderboard.

// Found even when split up, as in "f.uck". Only words that ordinary names don't make by accident.
const ANYWHERE = ["fuck", "phuck", "nigger", "nigga", "faggot", "cncbuni", "cncbuny", "porchmonkey", "chingchong", "kukluxklan", "whitepower",
  "whitepride", "siegheil", "gaschamber", "alqaeda", "binladen", "schoolshooter", "childmolester", "killyourself", "killurself", "killmyself",
  "hangyourself", "neckyourself", "selfharm", "hijodeputa"];
// Found inside a longer word, but not across a space: "a bit chill" is fine.
const INSIDE = ["bitch", "whore", "asshole", "arsehole", "bullshit", "shithead", "cocksuck", "dickhead", "bigdick", "bigcock", "blowjob",
  "hitler", "pedophile", "paedophile", "pedophilia", "caralho", "buceta", "niglet", "raghead", "towelhead", "jigaboo", "holocaust", "auschwitz",
  "swastika", "himmler", "goebbels", "taliban", "bestiality", "hentai", "handjob", "rimjob", "deepthroat", "gangbang", "creampie", "pornhub",
  "motherfcker", "shitface", "dumbass", "jackass", "kysnow", "arrombado", "hurensohn", "putangina", "bhenchod", "madarchod", "caonima"];
// Only found as a word of their own, since they are also in names like Yoshito, Scunthorpe, Dickson and therapist.
const WORDS = ["shit", "shitty", "shitter", "cunt", "cock", "dick", "pussy", "pussies", "penis", "vagina", "slut", "slutty", "twat", "wank",
  "wanker", "cum", "cumshot", "jizz", "dildo", "porn", "rape", "raper", "rapist", "raping", "molester", "pedo", "paedo", "nazi", "kike",
  "spic", "chink", "gook", "coon", "wetback", "paki", "fag", "dyke", "tranny", "trannies", "shemale", "retard", "retarded", "kys", "fcuk",
  "puta", "puto", "maricon", "viado", "1488", "negro", "beaner", "darkie", "kaffir", "fagot", "troon", "kkk", "molest", "raped", "rapeme",
  "incest", "shota", "suicide", "boob", "anus", "milf", "penises", "clit", "fck", "fuk", "bastard", "prick", "skank", "mierda", "pendejo",
  "cabron", "verga", "foda", "merda", "kurwa", "blyat", "cyka", "orospu", "siktir", "amk", "fotze", "putain", "encule", "kontol"];
// Also words of their own, but without every stand-in: those would catch "tilts" and "lol1".
const EXACT = "t[i1]+t+[s5z]|loli";
const OTHER_SCRIPTS = /씨발|시발|병신|개새끼|傻逼|操你妈|хуй|пизд|пидор|блять|섹스|좆|死ね/;

// Digits that stand in for letters, and any number of repeats: "n1gger", "fuuuck". A double letter has to stay
// double, so that Nigeria is fine.
const LOOKS = { a: "a4", b: "b8", e: "e3", g: "g69", i: "i1l", l: "l1", o: "o0", s: "s5", t: "t7", u: "uv" };
const pattern = word => word.replace(/(.)\1*/g, (run, letter) => `[${LOOKS[letter] ?? letter}]{${run.length},}`);
const any = words => words.map(pattern).join("|");

const anywhere = new RegExp(any(ANYWHERE));
const inside = new RegExp(any(INSIDE));
const words = new RegExp(`(?<!\\p{L})(?:${any(WORDS)}|${EXACT})[sz]?(?!\\p{L})`, "u");

// Cyrillic and Greek letters that look like Latin ones
const LATIN = { а: "a", с: "c", е: "e", к: "k", о: "o", р: "p", у: "y", х: "x", і: "i", ѕ: "s", т: "t", п: "n",
  α: "a", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x" };
const plain = name => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[а-яіѕα-ω]/g, letter => LATIN[letter] ?? letter);

export function offensive(name) {
  // Letters spelled out one by one make a word again: "s h i t"
  const joined = plain(name).replace(/(?<![\p{L}\p{N}])([\p{L}\p{N}])[ ._-](?=[\p{L}\p{N}](?![\p{L}\p{N}]))/gu, "$1");
  // BigDick is two words
  const split = plain(name.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 "));
  return anywhere.test(plain(name).replace(/[ ._-]/g, "")) || inside.test(joined)
    || words.test(joined) || words.test(split) || OTHER_SCRIPTS.test(name.normalize("NFC").toLowerCase().replace(/[ ._-]/g, ""));
}
