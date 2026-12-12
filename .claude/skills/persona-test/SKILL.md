---
name: persona-test
description: 食べくらべを5人のペルソナ（docs/personas.md）になりきって実際に使い、ユーザー目線で困った点・良かった点を docs/user-tests/ に記録し、docs/backlog.md を更新する。週次のユーザーテスト、「ユーザーテストして」「ペルソナでテスト」「バックログを見直して」と言われたときに使う。
---

# ペルソナでのユーザーテスト

コードを読んで推測するのではなく、**実際に画面を操作して**確かめる。開発者の目ではなく、その人の慣れ・端末・目的で判断する。

## 1. 準備

- `git checkout main && git pull --ff-only`（週次の改善では `weekly-improve` が作ったブランチの上で行う）
- `docs/personas.md` と `docs/backlog.md`、前回の `docs/user-tests/` の記録を読む（前回の指摘が直ったかも見る）
- サーバーを起動：`.claude/launch.json` の `tabekurabe` を preview_start（実データ。`.env` のキーを使う）
  - **無人の定期実行では preview_start が断られる**（2026-12-12）。そのときは Bash のバックグラウンドで `node --env-file-if-exists=.env server/index.js` を起動し、アプリ内ブラウザの navigate で `http://127.0.0.1:3100/` を開く。終わったら TaskStop で止め、`lsof -i :3100 -sTCP:LISTEN` で空いたことを確かめる
  - アプリ内ブラウザは `confirm()` に自動で「キャンセル」を返す（決定・削除が進まない）。決定を試すときは javascript_tool で `window.confirm = (m) => (msg = m, true)` にしてから押し、確認の文面も記録する
  - アプリ内ブラウザでは Service Worker が登録できず、コンソールに「An unknown error occurred when fetching the script」が出る。アプリの不具合ではない（Service Worker が関わる確認＝B-049 などはシミュレーターで）
  - 投票を受け取る側は、同じブラウザでは localStorage の `tabekurabe.voter`（と `tabekurabe.name`）を退避して消し、再読み込みすると別人になれる。終わったら戻す
  - 検索結果の件数・地名の正しさ・条件ごとの件数は、画面より `/api/search?keyword=…&filters=…`（`results` の件数と `address`）を node の fetch でまとめて見るほうが速い
- 結果の記録先：`docs/user-tests/YYYY-MM-DD.md`（日付は JST の今日）

## 2. 5人のシナリオを順に行う

`docs/personas.md` の各人の「テストのシナリオ」を、その人の条件で行う。

| ペルソナ | 画面の条件 |
|---|---|
| P1・P3 | resize_window の mobile（375×812）。P3 は途中で再読み込みして「中断 → 再開」を試す |
| P2・P4 | PC 幅（desktop）。P2 は最後にスマホ幅で割り勘も見る |
| P5 | mobile に加えて、javascript_tool で `document.documentElement.style.fontSize = "150%"`（大きい文字の代わり。確認が終わったら戻す） |

- 操作は computer / find / form_input で行い、迷った所・押し間違えそうな所・読まないと分からない言葉を、その人の感じ方で書き留める
- 「投票を受け取る側」は、同じ投票 URL を別のタブ（tabs_create）で開き、別人として回答する
- 各シナリオで、スクリーンショットを要所だけ撮る（全部は撮らない。`scale: 0.5`）。読み取りは find・get_page_text、大きさや位置は javascript_tool の数値で見る。コンソールエラーも見る
- 時間がかかりすぎるとき（1人 10 分以上）は、そのこと自体を指摘として記録する
- iPhone 固有の動き（キーボード・拡大）が気になったら `ios-check` スキルでシミュレーターでも見る
- P5 は iPhone の設定で文字を大きくしている。ブラウザの 150% とは別に、ときどきシミュレーターでも見る：
  `xcrun simctl ui <端末> content_size extra-extra-large` にして Safari で開き、終わったら `content_size large` に戻す（B-031）
- 終わったら P5 の文字の大きさと viewport を戻す（resize_window の desktop）

## 3. 記録（docs/user-tests/YYYY-MM-DD.md）

- 土曜の週の振り返りでは「目指す姿の数値」の表も書く：検索 → 投票を送るまでのタップ数、幹事が決めるまでのタップ数、受け取った人の回答のタップ数、地名検索の件数と範囲外の件数（基準は 2026-12-12b）

```markdown
# ユーザーテスト YYYY-MM-DD

対象：main の <コミットの短い ID>／データ：実データ（ホットペッパー）

## まとめ
- いちばん大きな問題：…
- 前回の指摘で直ったもの：B-xxx …

## P1 佐藤 美咲（24・女性・iPhone）
- シナリオ：できた／途中で止まった（どこで）・かかった時間の目安
- 😣 困った：…（その人の言葉で。例：「候補ってどこから見るの？」）
- 🙂 良かった：…
- 💡 あったらいい：…

（P2〜P5 も同じ形）
```

## 4. バックログを更新する（docs/backlog.md）

1. 記録の「困った」「あったらいい」を、既存の項目と照らす
   - 同じ問題がすでにある → その項目の「困った人」に追加し、「最後に見た日」を更新
   - 新しい問題 → 次の番号（B-xxx）で追加
   - 直っていた → 「完了」に移し、直った日と PR を書く
2. 各項目の点数を付け直す：**点数 = 影響 × 困った人数 ÷ 手間**
   - 影響：3＝目的を果たせない（決められない・送れない）／2＝迷う・時間がかかる／1＝気になる程度
   - 困った人数：P1〜P5 のうち何人か（1〜5）
   - 手間：1＝S（数時間）／2＝M（1日）／3＝L（数日・設計が要る）
3. 点数の高い順に「次にやる」を並べ替える
4. **できない項目**は「やらない」に移し、理由を書く：ホットペッパーで取れない情報（食べログの点数・口コミ本文・空席状況など）、Google が必要なもの、規約に触れるもの、公開（デプロイ）が必要なもの
5. 1か月以上誰も困っていない項目は点数を下げるか「保留」にする

## 5. 終わったら

- サーバーを止める（preview_stop）。作ったテスト用の投票はそのままでよい（30日で消える）
- 単体で使われたときは、記録とバックログの変更をコミットせずに報告する（コミット・PR は `weekly-improve` か、頼まれたときに行う）
