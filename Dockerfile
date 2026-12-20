FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm test && npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates && rm -rf /var/lib/apt/lists/*
RUN mkdir /data && chown node:node /data
VOLUME ["/data"]
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json firefox-package.js pagination.js advice.js server.js network.js pacing.js browser.js watches.js transfer.js shopname.js rules.js detect.js render.js filters.js details.js metadata.js offers.js rank.js search.js store.js mcp.js ./
COPY groups/ ./groups/
USER node
EXPOSE 8080
CMD ["node","server.js"]
