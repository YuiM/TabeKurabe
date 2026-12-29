import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

// 投票データの保存先（Node.js 標準の SQLite）。テストでは ":memory:" を使う
export function openDb(file = ":memory:") {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS polls (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      shop_ids   TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS votes (
      poll_id    TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
      voter      TEXT NOT NULL,
      name       TEXT NOT NULL,
      shop_id    TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, voter)
    );
    CREATE INDEX IF NOT EXISTS polls_created_at ON polls(created_at);
  `);
  // 追加した列（既存の DB にも足す）：幹事（作成者）のトークンのハッシュと、決定した店
  const cols = new Set(db.prepare("PRAGMA table_info(polls)").all().map((c) => c.name));
  if (!cols.has("owner")) db.exec("ALTER TABLE polls ADD COLUMN owner TEXT");
  if (!cols.has("decided_shop")) db.exec("ALTER TABLE polls ADD COLUMN decided_shop TEXT");
  // 日程調整：日程の候補（JSON の配列）と、決定した日程
  if (!cols.has("dates")) db.exec("ALTER TABLE polls ADD COLUMN dates TEXT");
  if (!cols.has("decided_date")) db.exec("ALTER TABLE polls ADD COLUMN decided_date TEXT");
  // 回答のしめきり（日本時間の日付「2026-12-12」。その日の終わりまで。なければ null）
  if (!cols.has("deadline")) db.exec("ALTER TABLE polls ADD COLUMN deadline TEXT");
  // 参加する人数（幹事を含む。「8人中3人が回答」を出すため。なければ null）（B-059）
  if (!cols.has("headcount")) db.exec("ALTER TABLE polls ADD COLUMN headcount INTEGER");
  // 参加する人の名前（JSON の配列。幹事にだけ見せ、「まだの人」を出すため。なければ null）（B-074）
  if (!cols.has("members")) db.exec("ALTER TABLE polls ADD COLUMN members TEXT");
  // お店（日程の候補があれば日程も）がすべて決まった時刻。決まるまでの時間を測るため（scripts/poll-stats.mjs）。
  // 列を足す前に決まった投票は null のまま（B-075）
  if (!cols.has("decided_at")) db.exec("ALTER TABLE polls ADD COLUMN decided_at INTEGER");
  db.exec(`CREATE TABLE IF NOT EXISTS availability (
    poll_id    TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    voter      TEXT NOT NULL,
    name       TEXT NOT NULL,
    answers    TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (poll_id, voter)
  )`);
  // ひとこと（参加者ごとに1つ。「辛いのは苦手」「30分遅れます」など）
  db.exec(`CREATE TABLE IF NOT EXISTS comments (
    poll_id    TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    voter      TEXT NOT NULL,
    name       TEXT NOT NULL,
    text       TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (poll_id, voter)
  )`);
  // 受け取った人が足したおすすめの店（1人1店まで・同じ店は1つだけ）。店の ID は polls.shop_ids にも入る（B-073）
  db.exec(`CREATE TABLE IF NOT EXISTS suggestions (
    poll_id    TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    voter      TEXT NOT NULL,
    name       TEXT NOT NULL,
    shop_id    TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (poll_id, voter),
    UNIQUE (poll_id, shop_id)
  )`);
  // 食べられない物（1人に1つ。tags は選んだ札の JSON の配列、other は文）。名前つきの中身は幹事にだけ返す（B-098）
  db.exec(`CREATE TABLE IF NOT EXISTS needs (
    poll_id    TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    voter      TEXT NOT NULL,
    name       TEXT NOT NULL,
    tags       TEXT NOT NULL,
    other      TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (poll_id, voter)
  )`);
  return db;
}
