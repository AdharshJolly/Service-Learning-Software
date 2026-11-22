# Build context = repo root. NEXT_PUBLIC_* are inlined at build time, so they are build args.
FROM oven/bun:1 AS build
COPY --from=node:20-slim /usr/local/bin/node /usr/local/bin/node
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
RUN node "$(node -p "require.resolve('next/dist/bin/next')")" build

FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app /app
USER node
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["sh", "-c", "exec node \"$(node -p \"require.resolve('next/dist/bin/next')\")\" start -p 3000"]
