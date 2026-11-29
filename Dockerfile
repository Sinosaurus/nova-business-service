# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
FROM node:22.22.3-alpine@sha256:e58326d0d441090181ac150dc2078d3e2cf6a0d42e809aebba3ef5880935ffdd AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY scripts/require-pnpm.mjs scripts/require-pnpm.mjs
COPY apps/rest/package.json apps/rest/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/logger/package.json packages/logger/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY packages/platform-http/package.json packages/platform-http/package.json
COPY packages/service-clients/package.json packages/service-clients/package.json
RUN --mount=type=cache,id=pnpm,target=/app/.pnpm-store pnpm install --frozen-lockfile

FROM dependencies AS build
ARG APP=rest
COPY . .
RUN pnpm build && pnpm deploy --legacy --filter @nova-cbb/${APP} --prod /prod/app

FROM node:22.22.3-alpine@sha256:e58326d0d441090181ac150dc2078d3e2cf6a0d42e809aebba3ef5880935ffdd AS runtime
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S -G app app
WORKDIR /app
COPY --from=build --chown=app:app /prod/app ./
USER app
EXPOSE 3000
CMD ["node", "--require", "@nova-cbb/observability/register", "dist/main.js"]
