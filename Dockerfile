# 食べくらべ
# 依存パッケージはありません（Node.js 標準機能のみ。Leaflet は public/vendor に同梱）
FROM node:26-alpine

ENV NODE_ENV=production \
    TZ=Asia/Tokyo \
    HOST=0.0.0.0 \
    PORT=3100 \
    DATA_DIR=/data
RUN apk add --no-cache tzdata \
 # 実行時は node だけを使う。npm・yarn・corepack は削除して、攻撃面と脆弱性の検出対象を減らす
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public

# 投票データはボリュームに置き、root 以外のユーザーで動かす
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3100/healthz || exit 1

# API キーはイメージに入れず、実行時に -e HOTPEPPER_API_KEY=... で渡す
CMD ["node", "server/index.js"]
