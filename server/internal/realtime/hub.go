// Package realtime fans Postgres NOTIFY events out to SSE subscribers.
//
// Every API instance runs one listener, so a write on any instance reaches
// subscribers on all instances without sticky sessions or a separate broker.
package realtime

import (
	"context"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Hub struct {
	mu   sync.Mutex
	subs map[uuid.UUID]map[chan int64]struct{}
}

func NewHub() *Hub {
	return &Hub{subs: map[uuid.UUID]map[chan int64]struct{}{}}
}

// Subscribe returns a channel that receives the newest rev for ws. Slow readers
// only ever see the latest value; intermediate revs are dropped, which is fine
// because clients pull everything since their cursor.
func (h *Hub) Subscribe(ws uuid.UUID) (<-chan int64, func()) {
	ch := make(chan int64, 1)
	h.mu.Lock()
	if h.subs[ws] == nil {
		h.subs[ws] = map[chan int64]struct{}{}
	}
	h.subs[ws][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs[ws], ch)
		if len(h.subs[ws]) == 0 {
			delete(h.subs, ws)
		}
		h.mu.Unlock()
	}
}

func (h *Hub) Publish(ws uuid.UUID, rev int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs[ws] {
		select {
		case <-ch: // drop the stale value
		default:
		}
		ch <- rev
	}
}

func (h *Hub) Subscribers() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, s := range h.subs {
		n += len(s)
	}
	return n
}

// Listen holds one dedicated connection on LISTEN and reconnects with backoff
// until ctx is cancelled.
func (h *Hub) Listen(ctx context.Context, pool *pgxpool.Pool, channel string) {
	backoff := time.Second
	for ctx.Err() == nil {
		err := h.listenOnce(ctx, pool, channel)
		if ctx.Err() != nil {
			return
		}
		slog.Warn("realtime listener stopped, reconnecting", "err", err, "in", backoff)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 30*time.Second)
	}
}

func (h *Hub) listenOnce(ctx context.Context, pool *pgxpool.Pool, channel string) error {
	conn, err := pgx.ConnectConfig(ctx, pool.Config().ConnConfig.Copy())
	if err != nil {
		return err
	}
	defer conn.Close(context.Background())
	if _, err := conn.Exec(ctx, "LISTEN "+pgx.Identifier{channel}.Sanitize()); err != nil {
		return err
	}
	slog.Info("realtime listener ready", "channel", channel)
	for {
		n, err := conn.WaitForNotification(ctx)
		if err != nil {
			return err
		}
		wsStr, revStr, ok := strings.Cut(n.Payload, ":")
		if !ok {
			continue
		}
		ws, err1 := uuid.Parse(wsStr)
		rev, err2 := strconv.ParseInt(revStr, 10, 64)
		if err1 != nil || err2 != nil {
			continue
		}
		h.Publish(ws, rev)
	}
}
