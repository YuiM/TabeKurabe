// 食べられない物（アレルギー・苦手・控えている）を、答える人が札で選び、幹事がまとめて見る（B-098）。
// - アレルギーと苦手は分けて集める。混ぜると、お店に伝えるときに重さが分からなくなる
// - 名前つきの中身は幹事にだけ返す（サーバーで分ける）。お店に伝える文には名前を入れない
// - 店が対応できるかはホットペッパーでは分からないので、店の良し悪しは判定しない
// サーバー（server/polls.js）と画面（app.js）とテスト（test/poll-needs.test.js）から使うので、DOM に触らない。

export const MAX_NEEDS_OTHER = 60;
export const NEED_GROUPS = [
  { title: "アレルギー", tags: [
    { key: "shellfish", label: "えび・かに" }, { key: "egg", label: "卵" }, { key: "milk", label: "乳" },
    { key: "wheat", label: "小麦" }, { key: "soba", label: "そば" }, { key: "nuts", label: "ナッツ・落花生" },
  ] },
  { title: "苦手・控えている", tags: [
    { key: "raw", label: "生もの" }, { key: "spicy", label: "辛いもの" }, { key: "meat", label: "肉" }, { key: "alcohol", label: "お酒" },
  ] },
];
const KEYS = NEED_GROUPS.flatMap((g) => g.tags.map((t) => t.key));

// 選んだ札を決まった順にそろえる。知らない札・配列でないものは null（サーバーは 400 にする）
export function cleanNeedTags(input) {
  if (!Array.isArray(input) || input.length > KEYS.length || input.some((k) => !KEYS.includes(k))) return null;
  return KEYS.filter((k) => input.includes(k));
}

// 1人分を読む形にする：「アレルギー：えび・かに、卵／苦手・控えている：お酒／そのほか：パクチー」
export function needsText(need) {
  if (!need) return "";
  return [
    ...NEED_GROUPS.map((g) => [g.title, g.tags.filter((t) => need.tags.includes(t.key)).map((t) => t.label).join("、")]),
    ["そのほか", need.other],
  ].filter(([, v]) => v).map(([k, v]) => `${k}：${v}`).join("／");
}

// 幹事が見るまとめ：札ごとの人数と名前（多い順。同じなら札の並び順）と、文で書かれたもの
export function summarizeNeeds(needs) {
  const list = needs ?? [];
  return {
    people: list.length,
    groups: NEED_GROUPS.map((g) => ({
      title: g.title,
      items: g.tags.map((t) => ({ label: t.label, names: list.filter((n) => n.tags.includes(t.key)).map((n) => n.name) }))
        .filter((t) => t.names.length).sort((a, b) => b.names.length - a.names.length),
    })).filter((g) => g.items.length),
    others: list.filter((n) => n.other).map((n) => ({ name: n.name, text: n.other })),
  };
}

// 予約のときにお店へ伝える文。だれのことかは書かない。when は決まった日時（なければ省く）
export function needsShopMessage(needs, { when = null } = {}) {
  const { people, groups, others } = summarizeNeeds(needs);
  if (!people) return "";
  return [
    `食べられない物がある人が${people}人います。対応できるか教えてください。`,
    when && `日時：${when}`,
    ...groups.map((g) => `${g.title}：${g.items.map((t) => `${t.label} ${t.names.length}人`).join("、")}`),
    ...others.map((o) => `そのほか：${o.text}（1人）`),
  ].filter(Boolean).join("\n");
}
