# Today Wall server: one container, one volume (DECISIONS D1).
# The client is built first (npm run build) and copied in; the image has
# no build step so a plain `docker build` on any small server works.

FROM node:26-alpine

WORKDIR /app

# Dependencies first: the layer survives source changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# The built client and the server source.
COPY dist/client ./dist/client
COPY src/server ./src/server
COPY src/shared ./src/shared
# The seed, so `docker compose exec app node scripts/seed.mjs` (the
# README's optional demo data) is there to run.
COPY scripts ./scripts

# sharp ships prebuilt binaries for musl via optional deps; fall back to
# source build only if the prebuilt one is missing.
ENV NODE_ENV=production
ENV DATA_DIR=/data
ENV PORT=3000

VOLUME /data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "src/server/src/index.ts"]
