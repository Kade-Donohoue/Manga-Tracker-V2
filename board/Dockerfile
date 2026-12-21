# Bull Board for Kumo's queues. Build from deploy/compose.yaml, or: docker build -t kumo-board board/
FROM node:24-bookworm-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY server.js auth.js jsonc.js ./
COPY public ./public
ENV NODE_ENV=production
# config.jsonc is mounted at /app/config.jsonc (see deploy/)
USER node
EXPOSE 5911
CMD ["node", "server.js"]
