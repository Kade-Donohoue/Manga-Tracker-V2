# Kumo: Node + Google Chrome + Xvfb (Chrome runs headful on a virtual display).
# Build from the repo root's deploy/compose.yaml, or: docker build -t kumo kumo/
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN pnpm run build && pnpm prune --prod

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Xvfb for the virtual display, tini as PID 1; then Google Chrome stable and its libraries
# (patchright's installer, amd64 only)
RUN apt-get update \
 && apt-get install -y --no-install-recommends xvfb tini \
 && npx patchright install --with-deps chrome \
 && rm -rf /var/lib/apt/lists/* /root/.npm \
 && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
# (Xvfb only creates its socket directory when run as root; Kumo runs as "node")
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENV NODE_ENV=production
# config.jsonc is mounted at /app/config.jsonc (see deploy/)
USER node
EXPOSE 8080
ENTRYPOINT ["tini", "--", "docker-entrypoint.sh"]
CMD ["node", "dist/app.js"]
