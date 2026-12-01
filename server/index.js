import { createApp } from "./app.js";

const hotpepperKey = process.env.HOTPEPPER_API_KEY || "";
const googleKey = process.env.GOOGLE_PLACES_API_KEY || "";
const port = Number(process.env.PORT) || 3100;
const host = process.env.HOST || "127.0.0.1";

if (!hotpepperKey && !googleKey) {
  console.warn("API キーが未設定のため、デモモード（架空のサンプルデータ）で起動します。.env.example を参考に .env を作成してください");
} else {
  if (!hotpepperKey) console.warn("HOTPEPPER_API_KEY が未設定です（ホットペッパーの結果は表示されません）");
  if (!googleKey) console.log("Google Places API は使わずに起動します（Google の評価は表示されません）");
}

createApp({ hotpepperKey, googleKey }).listen(port, host, () => {
  console.log(`食べくらべ: http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
});
