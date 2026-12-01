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
  return db;
}
