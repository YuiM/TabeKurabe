import { test } from "node:test";
import assert from "node:assert/strict";
import { NEED_GROUPS, cleanNeedTags, needsText, summarizeNeeds, needsShopMessage } from "../public/poll-needs.js";

const NEEDS = [
  { name: "さとう", tags: ["egg", "raw"], other: "" },
  { name: "たなか", tags: ["shellfish"], other: "サバのアレルギー" },
  { name: "すずき", tags: ["shellfish", "alcohol"], other: "" },
];

test("食べられない物の札：決まった順にそろえ、知らない札は受け付けない", () => {
  assert.deepEqual(cleanNeedTags(["alcohol", "egg", "egg"]), ["egg", "alcohol"]);
  assert.deepEqual(cleanNeedTags([]), []);
  for (const bad of [null, "egg", ["natto"], [1], [{}], ["__proto__"], Array(11).fill("egg")]) assert.equal(cleanNeedTags(bad), null);
  const keys = NEED_GROUPS.flatMap((g) => g.tags.map((t) => t.key));
  assert.equal(new Set(keys).size, keys.length, "札の key は重ならない");
});

test("1人分の文：アレルギーと苦手を分けて書く", () => {
  assert.equal(needsText({ tags: ["shellfish", "egg", "alcohol"], other: "パクチー" }), "アレルギー：えび・かに、卵／苦手・控えている：お酒／そのほか：パクチー");
  assert.equal(needsText({ tags: [], other: "パクチー" }), "そのほか：パクチー");
  assert.equal(needsText(null), "");
});

test("幹事のまとめ：札ごとに多い順、だれかも分かる", () => {
  const s = summarizeNeeds(NEEDS);
  assert.equal(s.people, 3);
  assert.deepEqual(s.groups, [
    { title: "アレルギー", items: [{ label: "えび・かに", names: ["たなか", "すずき"] }, { label: "卵", names: ["さとう"] }] },
    { title: "苦手・控えている", items: [{ label: "生もの", names: ["さとう"] }, { label: "お酒", names: ["すずき"] }] },
  ]);
  assert.deepEqual(s.others, [{ name: "たなか", text: "サバのアレルギー" }]);
  assert.deepEqual(summarizeNeeds(undefined), { people: 0, groups: [], others: [] });
});

test("お店に伝える文：人数と内容だけで、名前は入れない", () => {
  const text = needsShopMessage(NEEDS, { when: "1/8(金) 19:00" });
  assert.equal(text, [
    "食べられない物がある人が3人います。対応できるか教えてください。",
    "日時：1/8(金) 19:00",
    "アレルギー：えび・かに 2人、卵 1人",
    "苦手・控えている：生もの 1人、お酒 1人",
    "そのほか：サバのアレルギー（1人）",
  ].join("\n"));
  for (const { name } of NEEDS) assert.ok(!text.includes(name));
  assert.ok(!needsShopMessage(NEEDS).includes("日時"));
  assert.equal(needsShopMessage([]), "");
});
