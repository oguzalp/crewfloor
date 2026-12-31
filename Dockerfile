# Pinned by digest so a rebuild of the same commit gets the same base; bump it on purpose.
# Debian trixie, not bookworm: bookworm's zlib1g carries a CRITICAL that Debian will not fix (#274).
FROM node:22-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS base
# npm 11 no longer bundles cross-spawn; the base image's npm 10 ships a vulnerable copy (#274).
RUN npm install -g npm@11.21.3 && npm install -g pnpm@11.10.0
WORKDIR /app
# Manifests first: the install layer is reused until a dependency changes, so
# a source-only change skips straight to the build step.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/runner/package.json apps/runner/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# #17: only a README here unless a distribution adds extensions, which every app builds in.
COPY extensions ./extensions
# The pnpm store lives in a BuildKit cache, so a changed lockfile downloads
# only the new packages. Packages are copied out of it, not linked.
RUN --mount=type=cache,id=crewfloor-pnpm,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --package-import-method copy
# Each image copies only its own sources, so a change in one app leaves the others' layers cached.
COPY packages ./packages

FROM base AS web
COPY apps/web ./apps/web
ENV NEXT_TELEMETRY_DISABLED=1
ENV API_INTERNAL_URL=http://api:4310
# Next's build cache survives between image builds.
RUN --mount=type=cache,id=crewfloor-next,target=/app/apps/web/.next/cache \
    pnpm --filter @crewfloor/web build
# The cache mount leaves no directory behind; Next writes here at runtime, as the non-root user.
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@crewfloor/web", "start"]

FROM base AS api
COPY apps/api ./apps/api
# #269: the API hands the runner of this build to the machines that are set up as runners.
COPY apps/runner ./apps/runner
ENV API_BIND=0.0.0.0
USER node
EXPOSE 4310
CMD ["pnpm", "--filter", "@crewfloor/api", "start"]

FROM base AS worker
COPY apps/api ./apps/api
USER node
CMD ["pnpm", "--filter", "@crewfloor/api", "worker"]
