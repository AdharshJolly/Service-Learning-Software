# Build context = repo root. NEXT_PUBLIC_* are inlined at build time, so they are build args.
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/validation/package.json packages/validation/
RUN bun install --frozen-lockfile --filter 'service-learning-web' --filter '@service-learning/validation'
COPY packages/validation packages/validation
COPY apps/web apps/web
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/apps/web
RUN bun --bun run next build

FROM oven/bun:1-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app /app
USER bun
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["bun", "--bun", "run", "next", "start", "-p", "3000"]
