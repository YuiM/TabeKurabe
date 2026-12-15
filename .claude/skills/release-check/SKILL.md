---
name: release-check
description: 食べくらべのコミット・PR 前の確認（npm test、Semgrep、必要なら手元の OWASP ZAP、ブラウザでの動作確認）。コードを変えてコミットする前、PR を出す前、「確認して」「検査して」と言われたときに使う。
---

# コミット前の確認

上から順に行い、失敗したら直してからやり直す。結果（件数・指摘数）は PR の「確認」欄に書く。

## 0. まとめて回す（ふだんはこれ）

```bash
npm run -s check   # テスト・Semgrep・sw.js の VERSION を確かめ、成功なら3行だけ出す。失敗したときだけ詳しく出す
```

成功したら 3. 以降へ進む。1.・2. は失敗の原因を調べるときや、ルールを変えたときに個別に回す。

## 1. テスト

```bash
npm test
```

- 新しい機能・直した不具合には、`test/` にテストを足す（API は `api.test.js`、投票は `polls.test.js`）
- 外部 API の失敗（タイムアウト・HTTP エラー）を扱うコードは、失敗時の振る舞いもテストする

## 2. Semgrep（SAST）

```bash
semgrep scan --metrics=off --validate --config .semgrep/
semgrep scan --metrics=off --exclude test --exclude data --exclude public/vendor \
  --config p/javascript --config p/nodejs --config p/owasp-top-ten --config p/secrets --config .semgrep/ --error --quiet
```

- 指摘 0 件が条件。`nosemgrep` で黙らせる前に、本当に誤検知かを確かめ、理由をコメントに書く
- `.semgrep/` のルールを変えたら先に `--validate`（YAML が壊れていると 0 件で素通りする）

## 3. OWASP ZAP（サーバー・API・ヘッダーを変えたとき）

フロントだけの変更なら CI に任せてよい。Docker は Colima で動いている。
**ZAP に渡すファイルはリポジトリの `scan-specs/`（git 管理外）に置く**。スクラッチパッド（/private/tmp）は Colima から見えない。

```bash
docker build -t tabekurabe:scan .
docker network create tkscan 2>/dev/null; docker rm -f tkapp 2>/dev/null
docker run -d --name tkapp --network tkscan -e NODE_ENV=scan -e RATE_LIMIT_SCALE=100 tabekurabe:scan
mkdir -p scan-specs && chmod 777 scan-specs && cp .zap/rules.tsv scan-specs/
# 受動スキャン
docker run --rm --network tkscan -v "$PWD/scan-specs:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t http://tkapp:3100/ -c rules.tsv -a -I -r baseline.html
```

能動スキャン（API を変えたとき）は、日程つきの投票を作り、`docs/openapi.yaml` の `POLL_ID`・`DATE_1` を置き換えた仕様を
`scan-specs/openapi.yaml` に置いてから、`zap-api-scan.py -t openapi.yaml -f openapi -c rules.tsv -a -I -z "-config scanner.threadPerHost=1"` で実行する
（投票の作り方は `.github/workflows/security.yml` の「Prepare scan spec」と同じ。tkapp には `docker exec` か一時的なポート公開で届く）。

- 既知の WARN は 10031 だけ。新しい WARN/FAIL が出たら原因を調べる
- スキャン後に `docker logs tkapp | grep -c "comment status=200"` などで、書き込みが入力エラーで全部はじかれていないか見る（CI は回答・投票・ひとことがそれぞれ 50 件超を求める）
- 終わったら `docker rm -f tkapp`

## 4. ブラウザで動かす

画面に出る変更なら、`.claude/launch.json` の `tabekurabe` を preview_start で起動して確かめる。

- コンソールエラーが無いこと（CSP 違反も含む）
- 変えた画面の操作を実際に行う。スマホ幅（resize_window の mobile）でも見る
- `public/` を変えたら `public/sw.js` の `VERSION` と `public/app.js` の `APP_VERSION` を同じ値に上げたか確認する（check が食い違いを知らせる）
- iPhone 固有の動き（キーボード・拡大・タップ）が関わるなら `ios-check` スキルも使う

## 5. 最後に

- `git diff` に `.env`・API キー・`data/`・`scan-specs/` が入っていないこと
- API を変えたら `docs/openapi.yaml`、検査や対策を変えたら `docs/security-testing.md`、機能を足したら `README.md` を直したか
