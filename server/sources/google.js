// Google Places API (New) Text Search
// https://developers.google.com/maps/documentation/places/web-service/text-search
const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
const FIELDS = [
  "places.id", "places.displayName", "places.formattedAddress", "places.location",
  "places.rating", "places.userRatingCount", "places.googleMapsUri", "places.priceLevel",
  "places.primaryTypeDisplayName", "places.currentOpeningHours.openNow",
].join(",");

const PRICE = {
  PRICE_LEVEL_FREE: "無料", PRICE_LEVEL_INEXPENSIVE: "¥", PRICE_LEVEL_MODERATE: "¥¥",
  PRICE_LEVEL_EXPENSIVE: "¥¥¥", PRICE_LEVEL_VERY_EXPENSIVE: "¥¥¥¥",
};

export async function searchGoogle({ keyword, lat, lng, radius = 1000 }, { apiKey, fetch = globalThis.fetch } = {}) {
  const body = {
    textQuery: keyword || "レストラン",
    languageCode: "ja",
    regionCode: "JP",
    pageSize: 20,
  };
  if (lat != null && lng != null) {
    body.locationBias = { circle: { center: { latitude: lat, longitude: lng }, radius: Math.min(radius, 50000) } };
  }
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": FIELDS },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Places API エラー: ${json?.error?.message ?? `HTTP ${res.status}`}`);
  return (json.places ?? []).map(toEntry);
}

function toEntry(p) {
  return {
    source: "google",
    id: p.id,
    name: p.displayName?.text ?? "",
    address: (p.formattedAddress ?? "").replace(/^日本、(〒\d{3}-\d{4}\s*)?/, ""),
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    genre: p.primaryTypeDisplayName?.text ?? null,
    photo: null,
    google: {
      url: p.googleMapsUri ?? null,
      rating: p.rating ?? null,
      ratingCount: p.userRatingCount ?? 0,
      price: PRICE[p.priceLevel] ?? null,
      openNow: p.currentOpeningHours?.openNow ?? null,
    },
  };
}
