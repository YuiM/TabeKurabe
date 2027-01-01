# 食べくらべ（TabeKurabe）

飲み会の店選びのためのグルメ検索アプリ。ホットペッパーの店舗情報で検索・比較し、食べログ・一休へはリンクで飛ぶ。
比較表・投票（日程調整・候補の追加・ひとこと・決定）・割り勘・マイリストがある。

## 構成

- Node 22.13 以上、**依存パッケージはゼロ**（node:sqlite・node:test・素の http サーバー）。npm パッケージを足さない
- `server/`：`index.js`（起動）→ `app.js`（ルーティング・CSP・CSRF・回数制限）、`polls.js`（投票）、`areas.js`（地名 → エリア）、`merge.js`（同じ店をまとめる）、`hours.js`（営業時間・年末年始）、`scenes.js`（「新年会」など場面の言葉）、`station.js`（行き方の文 → 駅から徒歩何分）、`sources/`（ホットペッパー・外部リンク）、`demo.js`（API キーなしのデモデータ）
- `public/`：素の JS（`app.js`）・CSS・Service Worker（`sw.js`）。Leaflet は `public/vendor/` に版を固定して同梱
- 画面の決まりごとのうち DOM に触らないもの（`my-polls.js`・`poll-defaults.js`・`query-words.js`・`poll-answers.js`・`poll-members.js`・`poll-needs.js`・`poll-standing.js`・`poll-suggest.js`・`split-bill.js`）は `public/` の別ファイルにして `test/` で単体テストする。ファイルを足したら `public/sw.js` の保存する一覧にも足す
- `docs/openapi.yaml`：API 仕様（ZAP の能動スキャンにも使う）。`docs/security-testing.md`：検査と対策の一覧

## 守ること

- **データの出どころ**：データを取る API はホットペッパーだけ。食べログ・一休は利用規約でスクレイピング禁止のため**リンクだけ**。Google Places はコード上は任意（`GOOGLE_PLACES_API_KEY`）で残っているが、有料なので使わない（キーを設定しない、Google が前提の機能を足さない）
- **秘密情報**：API キーは `.env`（git 管理外）にだけ置く。表示・ログ出力・コミットをしない
- **XSS**：画面は `el()` と `textContent` で組み立てる。innerHTML・insertAdjacentHTML・HTML 文字列は使わない。CSP に `unsafe-inline` を足さない
- **SQL**：必ずプレースホルダ。文字列で組み立てない
- **外部 API**：fetch には必ず `AbortSignal.timeout()` を付ける。失敗した結果はキャッシュしない
- **入力**：サーバーで形・長さを検証する。書き込み API は JSON のみ・Origin を確認
- **フロントを変えたら** `public/sw.js` の `VERSION` と `public/app.js` の `APP_VERSION` を同じ値に1つ上げる（古いキャッシュが残るため。画面は2つが食い違うとサーバーの版に合わせて1回読み直す。B-049）
- **API を変えたら** `docs/openapi.yaml` も直す。ZAP が成功させられる例（`example`、配列は `items` 側）を書く
- **iPhone の Safari**：入力欄の文字は `max(16px, 1rem)`（16px 未満だと選んだときに画面が拡大する）
- **デザイン**：「のれんと判子」（`docs/design.md`）に従う。色は CSS の変数だけを使い、新しい色を足さない。明朝は大きい見出しだけ

## 進め方

- 説明・コミットメッセージ・PR は日本語で書く
- 1つの機能のまとまりごとにブランチ → PR。手順は `feature-cycle` スキル、コミット前の確認は `release-check` スキル、iPhone での確認は `ios-check` スキル
- 毎日の改善は4アプリ共通のやり方で回す：`/Users/yuichiromori/GitApp/CLAUDE.md` と共通スキル `daily-improve`（`/Users/yuichiromori/GitApp/.claude/skills/daily-improve/`）。定期実行 `gitapp-daily-improve` が毎日1回まわす（土曜は週の振り返り：5人全員の通し・来週のテーマ・スキルの改善。日程は共通 CLAUDE.md）。テストの中身は `persona-test`、ペルソナは `docs/personas.md`、次にやることは `docs/backlog.md`
- ユーザーが「Go」と言ったら、`daily-improve` を TabeKurabe で確認なしに1周回す
- **ユーザーに質問はしない**（決めてほしいことはバックログとレポートに書く）。何を作るか・どう直すかは、バックログとペルソナに照らして自分で決め、理由を PR に書く
- **マージ**：毎日の改善の `daily/`（土曜の週の振り返りは `weekly/`）の PR は、CI がすべて合格したら確認なしでマージする（2026-12-07 のユーザーの指示「毎日改善してマージするまでがタスク」）。それ以外の PR はユーザーに頼まれたときだけ。どちらもマージコミット（件名は「PR のタイトル (#番号)」）。GitHub の自動マージは使わない
- 公開（デプロイ・ホスティング）はまだしない。こちらから提案もしない

## コマンド

```bash
npm start          # http://localhost:3100（.env に HOTPEPPER_API_KEY がなければデモデータ）
npm test           # node:test
npm run -s check   # テスト・Semgrep・sw.js の VERSION をまとめて確かめ、結果だけを数行で出す
```
