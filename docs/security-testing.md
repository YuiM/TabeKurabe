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

能動スキャンは、実在する投票を作ってから `docs/openapi.yaml` の `POLL_ID` を置き換え、
`zap-api-scan.py -t openapi.yaml -f openapi` で実行します（手順は `.github/workflows/security.yml` と同じ）。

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
| 他人による店の決定 | 決定は投票を作った端末（トークンのハッシュが一致）だけ。それ以外は 403。決定後の投票は 409 | polls.test.js |
| 表示の偽装 | 名前・タイトルの制御文字と双方向文字（RLO など）を除去、長さ制限 | polls.test.js |
| 秘密情報の漏えい | API キーは `.env`（git 管理外）とサーバーだけ。ブラウザ・ログに出さない。想定外のエラーは中身を返さない | Semgrep p/secrets・ルール |
| 通信の盗聴 | HTTPS の裏（TRUST_PROXY=1）では HSTS を送る | polls.test.js |
| 依存関係 | npm の依存パッケージはゼロ。Leaflet は版を固定して同梱。Actions は SHA 固定、Dependabot で7日待ってから更新 | Trivy |
| コンテナ | root 以外で実行、npm/yarn を削除、API キーはイメージに入れない | Trivy |

### 受け入れているもの

- **COEP（Cross-Origin-Embedder-Policy）を送っていない**：ホットペッパーの店舗写真と OpenStreetMap の地図が CORP ヘッダーを付けていないため、`require-corp` にすると表示できなくなる。COOP・CORP は送っている。
- **投票者の確認は端末ごとのトークンのみ**：ログインがないため、別の端末・ブラウザからは同じ人でも別人として投票できる。飲み会の店決めという用途で受け入れている。1つの投票は50人まで。
