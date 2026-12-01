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
  demo.js           デモ用の架空データ
  sources/
    hotpepper.js    ホットペッパー API
    google.js       Google Places API
    links.js        食べログ・一休への検索リンク
public/             画面（HTML/CSS/JS）
test/
```
