#!/bin/sh
# コミット前の確認（テスト・Semgrep）を回し、結果を数行だけ出す。
# 失敗したときだけ、失敗した部分の出力を出す（Claude が読む量を減らすため）。
cd "$(dirname "$0")/.." || exit 1
tmp=$(mktemp -d)
status=0

if node --test test/*.test.js >"$tmp/test.log" 2>&1; then
  echo "test: $(grep -E '^ℹ (pass|fail) ' "$tmp/test.log" | tr '\n' ' ')"
else
  status=1
  echo "test: 失敗"
  grep -E '^not ok|^# Subtest|Error|expected|actual|ℹ (pass|fail) ' "$tmp/test.log" | head -40
fi

if command -v semgrep >/dev/null 2>&1; then
  if semgrep scan --metrics=off --exclude test --exclude data --exclude public/vendor \
    --config p/javascript --config p/nodejs --config p/owasp-top-ten --config p/secrets --config .semgrep/ \
    --error --quiet >"$tmp/semgrep.log" 2>&1; then
    echo "semgrep: 指摘 0 件"
  else
    status=1
    echo "semgrep: 指摘あり"
    head -60 "$tmp/semgrep.log"
  fi
else
  echo "semgrep: 未インストールのため省略"
fi

if git diff --quiet HEAD -- public/ 2>/dev/null; then :; else
  if git diff --quiet HEAD -- public/sw.js; then
    status=1
    echo "sw.js: public/ を変えたのに VERSION が上がっていない"
  fi
fi

# 画面の版は sw.js と app.js の2か所にある。食い違うと開くたびに読み直しが起きる（B-049）
sw_v=$(sed -n 's/^const VERSION = "\(.*\)";/\1/p' public/sw.js)
app_v=$(sed -n 's/^const APP_VERSION = "\(.*\)";/\1/p' public/app.js)
if [ "$sw_v" != "$app_v" ]; then
  status=1
  echo "版：sw.js の VERSION（$sw_v）と app.js の APP_VERSION（$app_v）が違う"
fi

rm -rf "$tmp"
exit $status
