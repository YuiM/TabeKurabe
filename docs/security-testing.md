# セキュリティ対策と検査

## 検査（CI の Security ワークフロー）

| 検査 | ツール | いつ | 失敗の条件 |
|---|---|---|---|
| SAST | Semgrep（p/javascript・p/nodejs・p/owasp-top-ten・p/secrets・`.semgrep/`） | PR・main・毎週 | 指摘が1件でもある |
| コンテナ | Trivy | PR・main・毎週 | 修正版のある CRITICAL がある |
| DAST（受動） | OWASP ZAP baseline | PR・main・毎週 | `.zap/rules.tsv` で FAIL にした項目 |
| DAST（能動） | OWASP ZAP API scan（`docs/openapi.yaml`） | PR・main・毎週 | 同上、またはスキャン中にサーバーエラー（5xx） |

結果は GitHub の Security タブ（Semgrep・Trivy）と、各ジョブの成果物（ZAP のレポート）で見られます。
DAST はデモモード（API キーなし）で動かすため、ホットペッパーの API 利用回数は消費しません。

### このアプリ固有の Semgrep ルール（`.semgrep/app-rules.yml`）

| ルール | 止めるもの |
|---|---|
| dangerous-html-sink | innerHTML・insertAdjacentHTML・eval など（画面は el() と textContent で組み立てる方針） |
| leaflet-html-string | 地図の吹き出しに文字列で HTML を渡す（店名で XSS になる） |
| sql-built-with-template | SQL の文字列組み立て（プレースホルダ必須） |
| outbound-fetch-without-timeout | 外部 API 呼び出しのタイムアウト漏れ |
| api-key-in-log | API キーをログに出す |
| server-outside-app | app.js を通らない HTTP サーバー |

ルールの YAML が壊れていると Semgrep は「0件」で素通りするため、CI では先に `--validate` で検証しています。

### 手元での実行

```bash
semgrep scan --metrics=off --exclude test --exclude data --exclude public/vendor \
  --config p/javascript --config p/nodejs --config p/owasp-top-ten --config p/secrets --config .semgrep/ --error
```

```bash
docker build -t tabekurabe:scan . && docker network create tkscan
docker run -d --name tkapp --network tkscan -e NODE_ENV=scan -e RATE_LIMIT_SCALE=100 tabekurabe:scan
mkdir -p scan-specs && chmod 777 scan-specs && cp .zap/rules.tsv scan-specs/
docker run --rm --network tkscan -v "$PWD/scan-specs:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t http://tkapp:3100/ -c rules.tsv -a -I -r baseline.html
```

能動スキャンは、日程の候補つきの投票を作ってから `docs/openapi.yaml` の `POLL_ID`・`DATE_1` を置き換え、
`zap-api-scan.py -t openapi.yaml -f openapi` で実行します（手順は `.github/workflows/security.yml` と同じ）。

### スキャンの深さ（入力チェックではじかれていないか）

ZAP がすべて入力エラーではじかれていると、保存処理は検査されません。CI では、スキャン中に成功した
書き込み（日程の回答・投票・ひとこと）がそれぞれ50件を超えることを確かめています。気をつける点：

- OpenAPI（YAML）の `enum: [yes, no]` は真偽値として読まれる。文字列は必ず引用符で囲む
- 決定 API の例は幹事以外のトークンにしている（決定が成功すると投票・回答が締め切られ、以降の検査が浅くなるため）
- 候補の追加 API の例は幹事のトークンにしている（追加では締め切られないため）。配列の例は `items` 側に書く（配列そのものの `example` は ZAP が使わず、すべて 400 になった）
- おすすめの店 API（`/suggestion`）は1人1店なので、スキャン中に成功するのは最初の1回だけで、あとは 409 になる。
  保存・取り下げ・ほかの人の操作の拒否は単体テスト（polls.test.js）で確かめている
- 能動スキャンは `scanner.threadPerHost=1`（1つずつ順に実行）。並列だと、SQL インジェクション（40018）の検査が
  `name=ZAP AND 1=1` と `ZAP AND 1=2` を送る間に別の検査が同じ投票を書き換え、応答の違いを SQL の結果の違いと
  誤判定した（PR #4 の CI）。SQL はすべてプレースホルダで、SQL に見える名前がそのまま保存されることを単体テストで確認している

この確認で、決定 API が「店を保存してから日程の不正に気づいて 400 を返す（店だけ決まる）」不具合が見つかり、
確認をすべて済ませてからトランザクションで書き込むように直した。

## アプリの対策

| 脅威 | 対策 | テスト |
|---|---|---|
| XSS | 画面は DOM API（textContent）で組み立て、HTML 文字列を使わない。CSP は `script-src 'self'`（unsafe-inline なし） | Semgrep ルール、ZAP 40012/40014 |
| CSRF | 書き込み API は JSON のみ。Origin・Sec-Fetch-Site が別サイトなら 403。Cookie は使わない | polls.test.js |
| クリックジャッキング | `frame-ancestors 'none'` と `X-Frame-Options: DENY` | polls.test.js、ZAP 10020 |
| SQL インジェクション | すべてプレースホルダ | Semgrep ルール、ZAP 40018/40024 |
| パストラバーサル | 公開フォルダの外は 404、不正なエンコードは 400。店舗 ID は実在する形式（J+数字）だけ | api.test.js、ZAP 6 |
| 乱用・DoS | IP ごとの回数制限（429 + Retry-After）、本文 4KB、URL 2048 文字、リクエストのタイムアウト、外部 API のタイムアウト | polls.test.js |
| API 利用回数の浪費 | 同じ検索を5分キャッシュ。回数制限 | polls.test.js |
| なりすまし投票 | 投票者トークン（端末ごと）はハッシュで保存し、他人のトークンは返さない | polls.test.js |
| 健康に関わる情報（食べられない物）が他人に見える | 名前と中身は本人と幹事にだけ返す（サーバーで分ける）。みんなに送る LINE の案内文にも、お店に伝える文の名前にも入れない。ログには本文を出さない。投票の期限（30日）を過ぎると読めない | polls.test.js、poll-needs.test.js |
| 他人による店の決定 | 決定は投票を作った端末（トークンのハッシュが一致）だけ。それ以外は 403。決定後の投票・回答は 409 | polls.test.js |
| 中途半端な決定 | 店と日程の確認をすべて済ませてから、トランザクションでまとめて書き込む | polls.test.js |
| 表示の偽装 | 名前・タイトルの制御文字と双方向文字（RLO など）を除去、長さ制限 | polls.test.js |
| 秘密情報の漏えい | API キーは `.env`（git 管理外）とサーバーだけ。ブラウザ・ログに出さない。想定外のエラーは中身を返さない | Semgrep p/secrets・ルール |
| 通信の盗聴 | HTTPS の裏（TRUST_PROXY=1）では HSTS を送る | polls.test.js |
| 依存関係 | npm の依存パッケージはゼロ。Leaflet は版を固定して同梱。Actions は SHA 固定、Dependabot で7日待ってから更新 | Trivy |
| コンテナ | root 以外で実行、npm/yarn を削除、API キーはイメージに入れない | Trivy |

### 受け入れているもの

- **COEP（Cross-Origin-Embedder-Policy）を送っていない**：ホットペッパーの店舗写真と OpenStreetMap の地図が CORP ヘッダーを付けていないため、`require-corp` にすると表示できなくなる。COOP・CORP は送っている。
- **投票者の確認は端末ごとのトークンのみ**：ログインがないため、別の端末・ブラウザからは同じ人でも別人として投票できる。飲み会の店決めという用途で受け入れている。1つの投票は50人まで。
