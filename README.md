# 食べくらべ（TabeKurabe）

複数のグルメサイトの情報を1画面にまとめて見比べられるグルメ検索アプリです。

| 情報ソース | 扱い方 |
|---|---|
| ホットペッパーグルメ | 公式 API（リクルートWebサービス）で店舗・予算・写真を取得 |
| Google | （任意・有料）Places API (New) で評価・口コミ件数・営業中かどうかを取得 |
| 食べログ | **リンクのみ**（店名で検索した結果を開く） |
| 一休レストラン | **リンクのみ**（Google のサイト内検索で一休のページを探す） |

食べログ・一休レストランには公開 API がなく、どちらも利用規約で自動取得（スクレイピング）を禁止しています。そのため、このアプリでは両サイトのデータを取得していません。

ホットペッパーと Google で同じ店が見つかった場合は、店名と位置（150m 以内）が一致するかで判定して1件にまとめます。

## ほかのグルメアプリとの違い

1. **お店を並べて比べる**：気になる店を「候補」に入れ（最大6店）、予算・個室・禁煙・定休日・席数などを表で横に並べて比べられます。
2. **幹事モード（投票）**：候補から投票ページを作ってリンクで送ると、受け取った人が名前を入れて「ここがいい」に投票できます。会員登録はいりません（30日間有効）。
3. **こだわり条件と予算の上限**：個室・飲み放題・禁煙席・カードOK・ランチ・23時以降も営業、と予算の上限で絞り込めます。
4. **地図で見る**：検索結果をリストと地図で切り替え。地図から候補に入れられます。
5. **複数サイトへすぐ移動**：店ごとに、ホットペッパー・食べログ・一休の情報へワンタップで移動できます。
6. **ホーム画面に追加（PWA）**：アプリのように使え、電波が弱くても画面は開けます。

候補リストは使っている端末のブラウザに保存されます。投票の内容だけをサーバー（SQLite）に保存します。

## 起動

```bash
npm start            # http://127.0.0.1:3100
```

API キーが未設定の場合は、架空のサンプル店舗を使う**デモモード**で起動します。

## API キーの設定

`.env.example` を `.env` にコピーして、キーを入れてください。

- `HOTPEPPER_API_KEY`：https://webservice.recruit.co.jp/ で無料登録（クレジット表示が必要です）
- `GOOGLE_PLACES_API_KEY`：Google Cloud Console で「Places API (New)」を有効にして発行します。従量課金なので、キーの利用制限と予算アラートを設定してください

キーはサーバー側でだけ使い、ブラウザには送りません。ホットペッパーのキーだけでも動きます（Google 関連の並び順は自動で隠れます）。

## Docker

```bash
docker build -t tabekurabe .
docker run -d -p 3100:3100 -v tabekurabe-data:/data -e HOTPEPPER_API_KEY=... tabekurabe
```

HTTPS のリバースプロキシの後ろで動かすときは `-e TRUST_PROXY=1` を付けてください（HSTS と、回数制限の IP 判定に使います）。

## セキュリティ

SAST（Semgrep）・コンテナ検査（Trivy）・DAST（OWASP ZAP）を CI で毎回実行しています。対策と検査の内容は [docs/security-testing.md](docs/security-testing.md) を参照してください。

## 開発

```bash
npm run dev   # ファイル変更で自動再起動
npm test
```

```
server/
  index.js          起動・環境変数
  app.js            HTTP サーバー（/api/search, /api/health, 静的配信）
  merge.js          同じ店の統合・並び替え
  polls.js          投票（作成・投票・集計）
  db.js             SQLite（投票の保存）
  http-utils.js     JSON 読み込み・回数制限・CSRF 確認・キャッシュ
  demo.js           デモ用の架空データ
  sources/
    hotpepper.js    ホットペッパー API
    google.js       Google Places API
    links.js        食べログ・一休への検索リンク
public/             画面（HTML/CSS/JS）、Service Worker
  vendor/leaflet/   地図ライブラリ Leaflet 1.9.4（BSD-2-Clause）
docs/               API 仕様書（OpenAPI）、セキュリティ
.semgrep/ .zap/     SAST・DAST のルール
test/
```
