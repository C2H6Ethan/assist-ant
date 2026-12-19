# Node 22 slim, pinned to an exact version. Node 22.18+ runs .ts files by type
# stripping, so there is no build step.
# The docker CLI and the compose plugin are static binaries. They come from the official image,
# pinned by digest, and only the runner image gets them (the core never needs the CLI).
FROM docker:29.10.2-cli@sha256:cc8dfc3346c62e18fef4a763004e6a4a09edbe23c2796b5a531bc416fea27439 AS dockercli

FROM node:22.24.0-slim AS app

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY src ./src
COPY catalogue ./catalogue
COPY scripts/healthcheck.mjs ./scripts/healthcheck.mjs

# The node image ships a non-root user "node" (uid 1000).
USER node

# The Docker host-control runner (ADR 0005, 0015): the same app plus the docker CLI and compose.
FROM app AS runner
USER root
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
USER node
CMD ["node", "src/runner/main.ts"]

# The core is the default image (the last stage).
FROM app AS core
CMD ["node", "src/main.ts"]
