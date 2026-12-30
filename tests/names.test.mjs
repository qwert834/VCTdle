// Run with node --test tests/names.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { offensive } from "../names.mjs";

test("offensive names are caught, disguised or not", () => {
  for (const name of ["fuck", "FuckYou", "xXfuckerXx", "f.u.c.k", "fu ck", "fuuuuck", "fvck", "fück", "n1gger", "NIGGA", "ni99a", "f4ggot", "sh1t", "s h i t",
    "Shits", "BigDick69", "bigdick", "dick_head", "b1tch", "sonofabitch", "Hitler88", "kys", "rapist", "Player 1488", "cncbunni", "CNC_Bunn1", "cncbunny", "cnc buni", "fυck", "phuck", "White Power", "kill yourself", "Bin Laden", "KKK", "tits", "T1ts", "loli",
    "kurwa", "Merda", "suicide", "섹스", "死ね", "fuсk", "씨발", "хуй"]) {
    assert.equal(offensive(name), true, name);
  }
});

test("ordinary names are fine", () => {
  for (const name of ["Test Player", "TenZ", "nAts", "OXY", "aspas", "Yoshito", "Ashita", "Flash it", "Scunthorpe", "Dickson", "Hancock", "Cocktail",
    "Therapist", "Grape", "Nigeria", "Niger", "a bit chill", "Who really", "Assassin", "Class act", "Document", "Cucumber", "Spicy", "Retake", "Peacock",
    "Clutch god", "Vandal only", "Player 88", "Shiitake", "Pakistan", "Tilts", "lol1", "LOLs", "Grape melon", "Lolita", "Titan", "Manuscript", "Bunny", "Amkette", "Vergara", "Fukuoka", "Prickly",
    "Clitheroe", "Janus", "Trooner", "Negroni", "Montenegro", "Shotaro", "Νίκος", "Алексей", "페이커", "名前です"]) {
    assert.equal(offensive(name), false, name);
  }
});
