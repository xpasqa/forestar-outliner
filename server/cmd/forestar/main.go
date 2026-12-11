// Command forestar runs the Forestar API server.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/xpasqa/forestar/server/internal/ai"
	"github.com/xpasqa/forestar/server/internal/api"
	"github.com/xpasqa/forestar/server/internal/auth"
	"github.com/xpasqa/forestar/server/internal/config"
	"github.com/xpasqa/forestar/server/internal/db"
	"github.com/xpasqa/forestar/server/internal/realtime"
	"github.com/xpasqa/forestar/server/internal/syncsvc"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}

	authSvc := &auth.Service{
		Pool: pool, Mailer: auth.LogMailer{}, BaseURL: cfg.BaseURL,
		SessionTTL: cfg.SessionTTL, TokenTTL: cfg.LoginTokenTTL,
	}
	if !cfg.Dev() {
		slog.Warn("production mode is using the log mailer; configure a real email provider before launch")
	}
	syncSvc := &syncsvc.Service{Pool: pool}
	hub := realtime.NewHub()
	go hub.Listen(ctx, pool, syncsvc.NotifyChannel)

	aiClient := &ai.Client{BaseURL: cfg.AIBaseURL, APIKey: cfg.AIAPIKey, Model: cfg.AIModel, HTTP: &http.Client{}}
	if aiClient.Configured() {
		slog.Info("ai enabled", "base_url", cfg.AIBaseURL, "model", cfg.AIModel, "daily_limit", cfg.AIDailyLimit)
	} else {
		slog.Warn("ai disabled: set SUMOPOD_API_KEY to enable it")
	}

	a := api.New(cfg, pool, authSvc, syncSvc, hub, aiClient)
	go housekeeping(ctx, authSvc, a)

	// Long-lived SSE requests use baseCtx, so shutdown can end them promptly.
	baseCtx, cancelBase := context.WithCancel(context.Background())
	defer cancelBase()
	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           a.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    64 << 10,
		BaseContext:       func(_ net.Listener) context.Context { return baseCtx },
	}
	srv.RegisterOnShutdown(cancelBase)

	errc := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", cfg.Addr, "env", cfg.Env)
		errc <- srv.ListenAndServe()
	}()

	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		slog.Info("shutting down")
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}

func housekeeping(ctx context.Context, authSvc *auth.Service, a *api.API) {
	t := time.NewTicker(10 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := authSvc.Cleanup(ctx); err != nil {
				slog.Warn("cleanup failed", "err", err)
			}
			a.Sweep()
		}
	}
}
