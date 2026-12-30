import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 正規表現の後読み (?<= (?<! は、古い iPhone の Safari（16.4 より前）では構文エラーになり、
// そのファイル全体が動かなくなる（検索も投票ページも開けない）。画面のファイルでは使わない（PR #60 の確認役）
test("画面の JS に正規表現の後読みがない", () => {
  const dir = new URL("../public/", import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(files.includes("app.js") && files.includes("query-words.js"));
  for (const f of files) {
    const code = fs.readFileSync(new URL(f, dir), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.doesNotMatch(code, /\(\?<[=!]/, f);
  }
});
