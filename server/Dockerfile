# syntax=docker/dockerfile:1

FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/forestar ./cmd/forestar

# Minimal runtime: static binary, CA certificates, non-root user, no shell.
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/forestar /forestar
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/forestar"]
