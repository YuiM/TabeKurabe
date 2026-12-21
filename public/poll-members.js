// 参加する人の名前（名簿）と、答えた人の名前を照らして「まだ答えていない人」を出す（B-074）。
// 幹事が「さとう たなか すずき」のように入れておくと、答えた名前と照らして「まだ：たなか・すずき」になる。
// 答える人は自分で名前を打つので、表記のゆれ（全角・半角、空白、「さん」付け、姓だけ／姓名）を吸収する。
// サーバー（server/polls.js）と画面（app.js）とテスト（test/poll-members.test.js）から使うので、DOM に触らない。

export const MAX_MEMBERS = 50;
export const MAX_MEMBER_NAME = 20;

// 入力欄の文字を名前の配列にする。区切りは改行・空白・読点・カンマ。重複と空は除く
export function parseMembers(text) {
  if (typeof text !== "string") return [];
  const seen = new Set();
  const out = [];
  for (const raw of text.split(/[\s,、，・]+/u)) {
    const name = raw.trim().slice(0, MAX_MEMBER_NAME);
    const key = normalizeName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

// 比べるための形：全角半角をそろえ、カタカナをひらがなにし、空白を除き、小文字にし、最後の敬称を外す
export function normalizeName(name) {
  if (typeof name !== "string") return "";
  const s = name.normalize("NFKC").replace(/\s+/gu, "").toLowerCase()
    .replace(/[\u30a1-\u30f6]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const bare = s.replace(/(さん|くん|君|ちゃん|様|さま|氏)$/u, "");
  return bare || s;
}

// members（名簿）と names（答えた人の名前）を照らす。
// 同じ名前どうしを先に結び、残りは「片方がもう片方で始まる」（佐藤 ↔ 佐藤花子）で結ぶ（2文字以上のとき）。
// 1人の答えは名簿の1人にだけ結ぶ。返すのは { pending: まだの人（名簿の表記）, extra: 名簿にない答えた人 }
export function matchMembers(members, names) {
  const list = (members ?? []).map((m) => ({ name: m, key: normalizeName(m), done: false }));
  const answered = [...new Set(names ?? [])].map((n) => ({ name: n, key: normalizeName(n), used: false }));
  for (const a of answered) {
    const m = list.find((x) => !x.done && x.key === a.key);
    if (m) { m.done = true; a.used = true; }
  }
  for (const a of answered) {
    if (a.used || a.key.length < 2) continue;
    const m = list.find((x) => !x.done && x.key.length >= 2 && (a.key.startsWith(x.key) || x.key.startsWith(a.key)));
    if (m) { m.done = true; a.used = true; }
  }
  return { pending: list.filter((m) => !m.done).map((m) => m.name), extra: answered.filter((a) => !a.used).map((a) => a.name) };
}
