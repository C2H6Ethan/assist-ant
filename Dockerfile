# Node 22 slim, pinned to an exact version. Node 22.18+ runs .ts files by type
# stripping, so there is no build step.
FROM node:22.24.0-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY src ./src
COPY catalogue ./catalogue
COPY scripts/healthcheck.mjs ./scripts/healthcheck.mjs

# The node image ships a non-root user "node" (uid 1000).
USER node

CMD ["node", "src/main.ts"]
