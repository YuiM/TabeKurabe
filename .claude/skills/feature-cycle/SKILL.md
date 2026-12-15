---
name: feature-cycle
description: 食べくらべの機能開発の1周（main からブランチ → 実装 → 確認 → コミット → PR → CI → 頼まれたらマージと片付け）。「機能開発を継続」「次の機能を作る」「PR を作る」「PR をマージして」と言われたときに使う。
---

# 機能開発の1周

## 1. 始める

- 前の PR が開いていて「マージして続けて」と言われたら、先に「5. マージと片付け」を行う
- `git checkout main && git pull --ff-only` → `git checkout -b feature/<内容を表す英語>`
- 作るものは `docs/backlog.md` の「次にやる」の上から選ぶ（ユーザーテストで実際に困った点を優先する）。新しい機能を思いついたら、先にバックログに足して点数を付ける
- 決める前に README と既存の機能を見て重複を避ける
- データはホットペッパーの API で取れるものだけ（CLAUDE.md の「守ること」）

## 2. 作る

- サーバー：入力の検証、外部 API のタイムアウト、失敗をキャッシュしない、SQL はプレースホルダ
- 画面：`el()` と textContent、入力欄は 16px、`sw.js` の VERSION と `app.js` の APP_VERSION を同じ値に上げる
- API を足したら `docs/openapi.yaml`（ZAP が成功させられる例つき）と、必要なら `.github/workflows/security.yml` のスキャンの深さの確認
- テストを `test/` に足す
- README の機能一覧、`docs/security-testing.md` を更新する

## 3. 確かめる

`release-check` スキルの手順。iPhone 固有の動きに関わるなら `ios-check` スキルも。

## 4. コミットと PR

- コミットメッセージは日本語。1行目に機能のまとまり（例：「幹事の仕上げ：投票に候補を追加・ひとこと・割り勘」）、本文に箇条書き
- `git push -u origin <branch>` → `gh pr create`。PR の本文はこの形：

```markdown
## 概要
（何ができるようになったかを1〜2文）

## 追加した機能
- **機能名**：使い方と振る舞い

## 修正
- 確認中に見つけて直した不具合

## セキュリティ
- 入力の検証、新しい API の対策、ZAP での確認（該当するとき）

## 確認
- 実データ・ブラウザ・iPhone で確かめた流れ
- `npm test`：N 件成功、Semgrep：指摘 0 件、ZAP：…
```

- PR を作ったら ccd_pr の get_status / bind_pr で結び付け、CI を見る。Auto-fix はユーザーが「オンにする」と言ったら set_monitor で有効にする
- 後からコミットを足したら、PR の本文（件数・修正点）も更新する

## 5. マージと片付け（ユーザーに頼まれたときだけ）

1. 最新コミットで CI がすべて成功しているか確認：`gh pr view N --json headRefOid,mergeStateStatus,statusCheckRollup`
2. マージコミットでマージ：`gh pr merge N --merge --subject "<PR のタイトル> (#N)" --delete-branch`
3. `git fetch --prune`、手元が main の最新になっているか、マージ済みのブランチが残っていないか（`git branch --merged origin/main`）を確認
4. 自動マージは使わない。公開・デプロイの提案はしない
