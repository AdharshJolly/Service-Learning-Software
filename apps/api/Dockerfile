# Build context = repo root. Runs the API (and migrate/seed tools) with Bun.
FROM oven/bun:1 AS app
WORKDIR /app
ENV NODE_ENV=production
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/validation/package.json packages/validation/
RUN bun install --frozen-lockfile --filter '@service-learning/api' --filter '@service-learning/db' --filter '@service-learning/validation'
COPY packages packages
COPY apps/api apps/api
RUN mkdir -p /data/evidence /data/reports && chown -R bun:bun /data /app
USER bun
WORKDIR /app/apps/api
EXPOSE 3001
CMD ["bun", "run", "src/index.ts"]
