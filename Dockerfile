# syntax=docker/dockerfile:1
# Production image: the web app (homepage + /app/) and the Go API in one container.
# Built by GitHub Actions on releases/production and pushed to GHCR; servers only pull.

# ── Web app ──
FROM node:22-alpine AS web
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY index.html vite.config.ts tsconfig.json tsconfig.node.json ./
COPY app ./app
COPY public ./public
COPY src ./src
RUN pnpm build

# ── API ──
FROM golang:1.26-alpine AS api
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY server/ .
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/forestar ./cmd/forestar

# ── Runtime: static binary + web files, non-root, no shell ──
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=api /out/forestar /forestar
COPY --from=web /src/dist /web
ENV FORESTAR_WEB_DIR=/web
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/forestar"]
