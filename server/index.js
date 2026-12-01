import path from "node:path";
import { createApp } from "./app.js";
import { openDb } from "./db.js";

const env = process.env;
const hotpepperKey = env.HOTPEPPER_API_KEY || "";
const googleKey = env.GOOGLE_PLACES_API_KEY || "";
const port = Number(env.PORT) || 3100;
const host = env.HOST || "127.0.0.1";
const dbFile = env.DB_FILE || path.join(env.DATA_DIR || "data", "tabekurabe.db");
const trustProxy = env.TRUST_PROXY === "1";
const limitScale = Number(env.RATE_LIMIT_SCALE) || 1;

if (!hotpepperKey && !googleKey) {
  console.warn("API キーが未設定のため、デモモード（架空のサンプルデータ）で起動します。.env.example を参考に .env を作成してください");
} else {
  if (!hotpepperKey) console.warn("HOTPEPPER_API_KEY が未設定です（ホットペッパーの結果は表示されません）");
  if (!googleKey) console.log("Google Places API は使わずに起動します（Google の評価は表示されません）");
}
if (limitScale !== 1 && env.NODE_ENV === "production") {
  console.error("RATE_LIMIT_SCALE は本番（NODE_ENV=production）では使えません。脆弱性スキャンのときだけ NODE_ENV=scan で使ってください");
  process.exit(1);
}
if (limitScale !== 1) console.warn(`RATE_LIMIT_SCALE=${limitScale}：回数制限を変えています（脆弱性スキャン専用の設定です）`);

const logger = { info: (m) => console.log(m), error: (e) => console.error("ERROR", e) };
const server = createApp({ hotpepperKey, googleKey, db: openDb(dbFile), trustProxy, limitScale, logger });
server.listen(port, host, () => {
  console.log(`食べくらべ: http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
