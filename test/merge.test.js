import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeName, isSameShop, mergeResults, sortResults } from "../server/merge.js";
import { lunchPrice, rangeCode } from "../server/sources/hotpepper.js";
import { externalLinks, coreName } from "../server/sources/links.js";

test("店名の正規化：全角・空白・カッコ内の読みを無視する", () => {
  assert.equal(normalizeName("炭火焼鳥　とりくら（スミビヤキトリ）"), normalizeName("炭火焼鳥とりくら"));
  assert.equal(normalizeName("ＣＡＦＥ Ｄｅｍｏ"), "cafedemo");
});

test("同じ店の判定：名前が包含関係かつ150m以内", () => {
  const a = { name: "麺処 くらべや", lat: 35.66, lng: 139.70 };
  assert.ok(isSameShop(a, { name: "麺処くらべや 渋谷店", lat: 35.6601, lng: 139.70 }));
  assert.ok(!isSameShop(a, { name: "麺処くらべや 渋谷店", lat: 35.67, lng: 139.70 }), "1km 以上離れていれば別店舗");
  assert.ok(!isSameShop(a, { name: "鮨 みほん", lat: 35.66, lng: 139.70 }));
});

test("マージ：ホットペッパーと Google の同じ店を1件にまとめ、両方の情報を持つ", () => {
  const hp = [{ source: "hotpepper", id: "J1", name: "トラットリア サンプル", address: "東京都渋谷区道玄坂1-1", lat: 35.66, lng: 139.70, genre: "イタリアン", photo: "p.jpg", hotpepper: { budget: "¥4,000" } }];
  const g = [
    { source: "google", id: "G1", name: "トラットリア サンプル 渋谷", address: "東京都渋谷区道玄坂1-1", lat: 35.6601, lng: 139.70, genre: "レストラン", photo: null, google: { rating: 4.1, ratingCount: 10 } },
    { source: "google", id: "G2", name: "別の店", address: "", lat: 35.66, lng: 139.70, genre: null, photo: null, google: { rating: 4.8, ratingCount: 5 } },
  ];
  const out = mergeResults([hp, g], { lat: 35.66, lng: 139.70 });
  assert.equal(out.length, 2);
  const shop = out.find((s) => s.id === "J1");
  assert.deepEqual(shop.sources, ["hotpepper", "google"]);
  assert.equal(shop.name, "トラットリア サンプル");
  assert.equal(shop.google.rating, 4.1);
  assert.equal(shop.hotpepper.budget, "¥4,000");
  assert.equal(shop.distance, 0);
  assert.match(shop.links.tabelog, /^https:\/\/tabelog\.com\//);
  assert.equal(sortResults(out, "rating")[0].id, "G2");
  assert.equal(sortResults(out, "sources")[0].id, "J1");
});

test("マージ：同じソースの店は、名前が似ていて同じ建物でもまとめない（投票の列が消えないように。B-091）", () => {
  const hp = (id, name) => ({ source: "hotpepper", id, name, address: "", lat: 33.59, lng: 130.4, hotpepper: {} });
  const a = hp("J1", "もつ鍋 花"), b = hp("J2", "もつ鍋 花 別館");
  for (const list of [[a, b], [b, a]]) {
    const out = mergeResults([list]);
    assert.deepEqual(out.map((s) => [s.id, s.name]), list.map((s) => [s.id, s.name]));
  }
});

test("ホットペッパーの range 変換", () => {
  assert.equal(rangeCode(300), "1");
  assert.equal(rangeCode(1000), "3");
  assert.equal(rangeCode(9999), "5");
});

test("外部リンク：店名の核になる語と都道府県で検索する", () => {
  assert.equal(coreName("居酒屋 鶏なか"), "鶏なか");
  assert.equal(coreName("個室居酒屋 和菜屋 渋谷店"), "和菜屋");
  assert.equal(coreName("炭火焼鳥 とりくら【渋谷】"), "とりくら");
  assert.equal(coreName("居酒屋"), "居酒屋");
  // 福岡での検証で、宣伝文句を店名として検索していた実例
  assert.equal(coreName("宴会飲み放題無制限　はかた料理専門店 はかた商店 志木店"), "はかた商店");
  assert.equal(coreName("海鮮個室居酒屋 九州うまか 新大宮駅前店"), "九州うまか");
  assert.equal(coreName("【喫煙可/完全個室】炭火焼き鳥×博多もつ鍋・おでん 平成屋-へいせいや-　新宿店"), "平成屋");
  assert.equal(coreName("焼き鳥 元祖 ねぎ肝屋"), "ねぎ肝屋");
  assert.equal(coreName("御膳屋 天神"), "御膳屋");
  assert.equal(coreName("LE BISTRO AKi"), "LE BISTRO AKi");
  assert.equal(coreName("極味や 福岡パルコ店"), "極味や");
  assert.equal(coreName("九州蔵 くすぞう 渋谷店"), "くすぞう");
  assert.equal(coreName("鳥物語 渋谷店"), "鳥物語");
  assert.equal(coreName("博多もつ鍋 いっとく家 キャナルシティ博多前"), "いっとく家");
  assert.equal(coreName("黒船 博多本店"), "黒船");
  // 丸の内・天神での検証（2026-12-07）：店名の一部や業態の英語だけで検索していた実例
  assert.equal(coreName("オザミ トーキョー 丸ビル"), "オザミ トーキョー");
  assert.equal(coreName("アンティカ オステリア デル ポンテ"), "アンティカ オステリア デル ポンテ");
  assert.equal(coreName("HASU ハス kitchen&drinks"), "ハス");
  assert.equal(coreName("le Sourire ル スリール"), "ル スリール");
  assert.equal(coreName("ジャッカス ビストロダイニング Jackass BISTRO DINING"), "ジャッカス ビストロダイニング");
  assert.equal(coreName("The CRAFT Bar and Grill クラフト 天神"), "クラフト");
  assert.equal(coreName("焼き鳥ワイン酒場 とりぶどう TORI-BUDOU 今泉本店"), "とりぶどう");
  assert.equal(coreName("韓国料理 bibim ソラリアプラザ天神店"), "bibim");
  const l = externalLinks("居酒屋 鶏なか", "東京都渋谷区宇田川町1-1");
  assert.equal(l.tabelog, `https://tabelog.com/tokyo/rstLst/?sw=${encodeURIComponent("鶏なか")}`);
  assert.ok(l.ikyu.includes(encodeURIComponent("site:restaurant.ikyu.com 鶏なか 渋谷区")));
  assert.match(externalLinks("鮨 みほん", "大阪府大阪市北区").tabelog, /tabelog\.com\/osaka\//);
  assert.match(externalLinks("鮨 みほん", "").tabelog, /tabelog\.com\/rstLst\//);
});

test("おすすめ順は各サイトが返した順を保つ", () => {
  const items = [{ id: "a", sources: ["hotpepper"] }, { id: "b", sources: ["hotpepper"], google: { rating: 5 } }];
  assert.deepEqual(sortResults(items, "recommend").map((i) => i.id), ["a", "b"]);
});

test("ホットペッパーの「あり/なし」表記を true/false に", async () => {
  const { yesNo } = await import("../server/sources/hotpepper.js");
  assert.equal(yesNo("あり ：個室あり（2〜4名）"), true);
  assert.equal(yesNo("なし"), false);
  assert.equal(yesNo("利用不可"), false);
  assert.equal(yesNo("営業していない"), false);
  assert.equal(yesNo("未確認"), null);
  assert.equal(yesNo("貸切不可"), false);
  assert.equal(yesNo("貸切可 ：要相談"), true);
  assert.equal(yesNo("お子様連れ不可"), false);
  assert.equal(yesNo("お子様連れ歓迎 ：個室なので…"), true);
  assert.equal(yesNo(""), null);
});

test("予算が安い順：予算区分の上限で並べ、予算が分からない店は最後", () => {
  const items = [
    { id: "a", sources: ["hotpepper"], hotpepper: { budgetMax: 5000 } },
    { id: "b", sources: ["hotpepper"], hotpepper: { budgetMax: null } },
    { id: "c", sources: ["hotpepper"], hotpepper: { budgetMax: 1000 } },
    { id: "d", sources: ["google"] },
  ];
  assert.deepEqual(sortResults(items, "budget").map((i) => i.id), ["c", "a", "b", "d"]);
});

test("平均予算の文からランチの値段だけを取り出す（B-055）", () => {
  assert.equal(lunchPrice("ランチ ～999円(税込)/ディナー～3,990円(税込)"), "〜999円");
  assert.equal(lunchPrice("通常平均：2980円/宴会平均：4000円/ランチ平均：900円"), "900円");
  assert.equal(lunchPrice("lunch：2500円 dinner：4500円"), "2,500円");
  assert.equal(lunchPrice("ランチ1000円～、ディナー3000円～"), "1,000円〜");
  assert.equal(lunchPrice("ランチ：1000～1500円"), "1,000〜1,500円");
  assert.equal(lunchPrice("昼：1000円 夜：3000円"), "1,000円");
  // ランチの値段がない・円が付いていない数字は使わない
  assert.equal(lunchPrice("3,001～4,000円　【コース】3,980円～"), null);
  assert.equal(lunchPrice("ランチ営業 11時～"), null);
  assert.equal(lunchPrice("ランチ 1000～"), null);
  assert.equal(lunchPrice(null), null);
});
