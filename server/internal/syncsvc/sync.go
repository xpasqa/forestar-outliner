// Package syncsvc applies client ops to the node tree and serves change feeds.
//
// Conflict rule: last writer wins per field, ordered by a hybrid logical clock
// string ("<13-digit ms>-<4-digit counter>-<client id>") that sorts
// lexicographically. Writes to one workspace are serialized by locking its row,
// which also hands every changed node a unique, gap-free rev.
package syncsvc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	MaxOpsPerPush = 500
	MaxTextLen    = 10_000
	MaxSortLen    = 128
	maxDepth      = 2_000
	// NotifyChannel carries "<workspace id>:<rev>" after each commit.
	NotifyChannel = "bulet_changes"
	// Clocks further ahead than this are refused, so one bad device clock
	// cannot win every future conflict.
	maxClockSkew = 10 * time.Minute
)

var (
	ErrNotMember = errors.New("not a member of this workspace")
	ErrReadOnly  = errors.New("read-only access")

	idRe    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	colorRe = regexp.MustCompile(`^[a-z]{3,12}$`)
	hlcRe   = regexp.MustCompile(`^(\d{13})-(\d{4})-[A-Za-z0-9_-]{1,32}$`)
	sortRe  = regexp.MustCompile(`^[\x21-\x7e]{1,128}$`)
	dateRe  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

type Position struct {
	Parent string `json:"parent"`
	Sort   string `json:"sort"`
}

type Op struct {
	ID   string                     `json:"id"`
	Node string                     `json:"node"`
	TS   string                     `json:"ts"`
	Set  map[string]json.RawMessage `json:"set"`
}

type Rejection struct {
	Op     string `json:"op"`
	Field  string `json:"field,omitempty"`
	Reason string `json:"reason"`
}

type PushResult struct {
	Applied   []string    `json:"applied"`
	Duplicate []string    `json:"duplicate"`
	Rejected  []Rejection `json:"rejected"`
	Rev       int64       `json:"rev"`
}

type Node struct {
	ID        string    `json:"id"`
	Parent    string    `json:"parent"`
	Sort      string    `json:"sort"`
	Text      string    `json:"text"`
	Todo      bool      `json:"todo"`
	Done      bool      `json:"done"`
	Doing     bool      `json:"doing"`
	Priority  *int16    `json:"priority"`
	Due       *string   `json:"due"`
	Section   bool      `json:"section"`
	Collapsed bool      `json:"collapsed"`
	DoneOn    *string   `json:"doneOn"` // day completed, YYYY-MM-DD (Logbook)
	Logged    bool      `json:"logged"` // moved out of the outline into the Logbook
	Color     *string   `json:"color"`  // a trunk's chosen palette colour (nil: automatic)
	Deleted   bool      `json:"deleted"`
	Rev       int64     `json:"rev"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Workspace struct {
	ID   uuid.UUID `json:"id"`
	Name string    `json:"name"`
	Role string    `json:"role"`
	Rev  int64     `json:"rev"`
}

type Service struct {
	Pool *pgxpool.Pool
	Now  func() time.Time
	// Notify sends pg_notify on every commit, for several API instances that
	// each LISTEN. A single instance leaves it off and uses OnCommit instead,
	// which keeps no connection open (serverless Postgres can sleep).
	Notify bool
	// OnCommit is called after a push commits with the workspace's new rev.
	OnCommit func(ws uuid.UUID, rev int64)
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// Role returns the caller's role in a workspace, or ErrNotMember.
func (s *Service) Role(ctx context.Context, ws, user uuid.UUID) (string, error) {
	var role string
	err := s.Pool.QueryRow(ctx,
		`SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, ws, user).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotMember
	}
	return role, err
}

func (s *Service) Workspaces(ctx context.Context, user uuid.UUID) ([]Workspace, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT w.id, w.name, m.role, w.rev
		FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.user_id = $1 ORDER BY w.created_at`, user)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Workspace])
}

// ValidateOps checks shape before any database work. Field values are checked
// during apply, where a bad field rejects only that field.
func ValidateOps(ops []Op, now time.Time) error {
	if len(ops) == 0 {
		return errors.New("no ops")
	}
	if len(ops) > MaxOpsPerPush {
		return fmt.Errorf("at most %d ops per push", MaxOpsPerPush)
	}
	limit := now.Add(maxClockSkew).UnixMilli()
	for i, op := range ops {
		if !idRe.MatchString(op.ID) {
			return fmt.Errorf("op %d: invalid id", i)
		}
		if !idRe.MatchString(op.Node) || op.Node == "root" {
			return fmt.Errorf("op %d: invalid node id", i)
		}
		m := hlcRe.FindStringSubmatch(op.TS)
		if m == nil {
			return fmt.Errorf("op %d: invalid ts", i)
		}
		if ms, _ := strconv.ParseInt(m[1], 10, 64); ms > limit {
			return fmt.Errorf("op %d: ts is in the future", i)
		}
		if len(op.Set) == 0 {
			return fmt.Errorf("op %d: empty set", i)
		}
	}
	return nil
}

// Push applies ops in order inside one transaction.
func (s *Service) Push(ctx context.Context, ws uuid.UUID, ops []Op) (PushResult, error) {
	res := PushResult{Applied: []string{}, Duplicate: []string{}, Rejected: []Rejection{}}
	if err := ValidateOps(ops, s.now()); err != nil {
		return res, err
	}

	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		var rev int64
		if err := tx.QueryRow(ctx, `SELECT rev FROM workspaces WHERE id = $1 FOR UPDATE`, ws).Scan(&rev); err != nil {
			return err
		}
		start := rev

		for _, op := range ops {
			tag, err := tx.Exec(ctx,
				`INSERT INTO applied_ops (workspace_id, op_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, ws, op.ID)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				res.Duplicate = append(res.Duplicate, op.ID)
				continue
			}

			n, ts, exists, err := loadNode(ctx, tx, ws, op.Node)
			if err != nil {
				return err
			}
			changed := false
			fields := make([]string, 0, len(op.Set))
			for f := range op.Set {
				fields = append(fields, f)
			}
			sort.Strings(fields) // deterministic

			for _, f := range fields {
				if op.TS <= ts[f] {
					continue // a newer write already won this field
				}
				reason, err := applyField(ctx, tx, ws, &n, exists, f, op.Set[f])
				if err != nil {
					return err
				}
				if reason != "" {
					res.Rejected = append(res.Rejected, Rejection{Op: op.ID, Field: f, Reason: reason})
					continue
				}
				ts[f] = op.TS
				changed = true
			}
			res.Applied = append(res.Applied, op.ID)
			if !changed {
				continue
			}
			rev++
			if err := saveNode(ctx, tx, ws, n, ts, rev); err != nil {
				return err
			}
		}

		if rev != start {
			if _, err := tx.Exec(ctx, `UPDATE workspaces SET rev = $2 WHERE id = $1`, ws, rev); err != nil {
				return err
			}
			// Delivered to listeners only if the transaction commits.
			if s.Notify {
				if _, err := tx.Exec(ctx, `SELECT pg_notify($1, $2)`, NotifyChannel, fmt.Sprintf("%s:%d", ws, rev)); err != nil {
					return err
				}
			}
		}
		res.Rev = rev
		return nil
	})
	// Tell live listeners (in-process mode) once the commit is durable.
	if err == nil && s.OnCommit != nil && res.Rev > 0 && len(res.Applied) > 0 {
		s.OnCommit(ws, res.Rev)
	}
	return res, err
}

// applyField sets one field on n. It returns a non-empty reason when the value
// is refused (bad value, missing parent, cycle).
func applyField(ctx context.Context, tx pgx.Tx, ws uuid.UUID, n *Node, exists bool, field string, raw json.RawMessage) (string, error) {
	switch field {
	case "text":
		var v string
		if json.Unmarshal(raw, &v) != nil {
			return "text must be a string", nil
		}
		if len(v) > MaxTextLen {
			return "text too long", nil
		}
		n.Text = v
	case "todo", "done", "doing", "section", "collapsed", "logged", "deleted":
		var v bool
		if json.Unmarshal(raw, &v) != nil {
			return field + " must be a boolean", nil
		}
		switch field {
		case "todo":
			n.Todo = v
		case "done":
			n.Done = v
		case "doing":
			n.Doing = v
		case "section":
			n.Section = v
		case "collapsed":
			n.Collapsed = v
		case "logged":
			n.Logged = v
		case "deleted":
			n.Deleted = v
		}
	case "priority":
		var v *int16
		if json.Unmarshal(raw, &v) != nil || (v != nil && (*v < 1 || *v > 4)) {
			return "priority must be 1-4 or null", nil
		}
		n.Priority = v
	case "due", "doneOn":
		var v *string
		if json.Unmarshal(raw, &v) != nil {
			return field + " must be a date or null", nil
		}
		if v != nil {
			if !dateRe.MatchString(*v) {
				return field + " must be YYYY-MM-DD", nil
			}
			if _, err := time.Parse("2006-01-02", *v); err != nil {
				return field + " is not a valid date", nil
			}
		}
		if field == "due" {
			n.Due = v
		} else {
			n.DoneOn = v
		}
	case "color":
		var v *string
		if json.Unmarshal(raw, &v) != nil || (v != nil && !colorRe.MatchString(*v)) {
			return "color must be a palette name or null", nil
		}
		n.Color = v
	case "position":
		var p Position
		if json.Unmarshal(raw, &p) != nil {
			return "position must be {parent, sort}", nil
		}
		if p.Parent != "root" && !idRe.MatchString(p.Parent) {
			return "invalid parent", nil
		}
		if !sortRe.MatchString(p.Sort) || len(p.Sort) > MaxSortLen {
			return "invalid sort key", nil
		}
		if p.Parent == n.ID {
			return "a node cannot be its own parent", nil
		}
		if p.Parent != "root" {
			ok, err := parentAllowed(ctx, tx, ws, n.ID, p.Parent, exists)
			if err != nil {
				return "", err
			}
			if !ok {
				return "parent missing or move would create a cycle", nil
			}
		}
		n.Parent, n.Sort = p.Parent, p.Sort
	default:
		return "unknown field", nil
	}
	return "", nil
}

// parentAllowed reports whether parent exists and is not inside node's subtree.
func parentAllowed(ctx context.Context, tx pgx.Tx, ws uuid.UUID, node, parent string, nodeExists bool) (bool, error) {
	var found, cycle bool
	err := tx.QueryRow(ctx, `
		WITH RECURSIVE up(id, parent_id, depth) AS (
			SELECT id, parent_id, 0 FROM nodes WHERE workspace_id = $1 AND id = $2
			UNION ALL
			SELECT n.id, n.parent_id, up.depth + 1
			FROM nodes n JOIN up ON n.workspace_id = $1 AND n.id = up.parent_id
			WHERE up.depth < $4
		)
		SELECT EXISTS (SELECT 1 FROM up), EXISTS (SELECT 1 FROM up WHERE id = $3)`,
		ws, parent, node, maxDepth).Scan(&found, &cycle)
	if err != nil {
		return false, err
	}
	if !nodeExists {
		cycle = false // a brand-new node has no subtree yet
	}
	return found && !cycle, nil
}

func loadNode(ctx context.Context, tx pgx.Tx, ws uuid.UUID, id string) (Node, map[string]string, bool, error) {
	n := Node{ID: id, Parent: "root"}
	ts := map[string]string{}
	var raw []byte
	err := tx.QueryRow(ctx, `
		SELECT parent_id, sort_key, text, todo, done, doing, priority, to_char(due, 'YYYY-MM-DD'),
		       section, collapsed, to_char(done_on, 'YYYY-MM-DD'), logged, color, deleted, field_ts
		FROM nodes WHERE workspace_id = $1 AND id = $2`, ws, id).Scan(
		&n.Parent, &n.Sort, &n.Text, &n.Todo, &n.Done, &n.Doing, &n.Priority, &n.Due,
		&n.Section, &n.Collapsed, &n.DoneOn, &n.Logged, &n.Color, &n.Deleted, &raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return n, ts, false, nil
	}
	if err != nil {
		return n, ts, false, err
	}
	if err := json.Unmarshal(raw, &ts); err != nil {
		return n, ts, true, err
	}
	return n, ts, true, nil
}

func saveNode(ctx context.Context, tx pgx.Tx, ws uuid.UUID, n Node, ts map[string]string, rev int64) error {
	raw, err := json.Marshal(ts)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO nodes (workspace_id, id, parent_id, sort_key, text, todo, done, doing, priority, due,
		                   section, collapsed, deleted, field_ts, rev, done_on, logged, color)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11, $12, $13, $14, $15, $16::date, $17, $18)
		ON CONFLICT (workspace_id, id) DO UPDATE SET
			parent_id = EXCLUDED.parent_id, sort_key = EXCLUDED.sort_key, text = EXCLUDED.text,
			todo = EXCLUDED.todo, done = EXCLUDED.done, doing = EXCLUDED.doing,
			priority = EXCLUDED.priority, due = EXCLUDED.due, section = EXCLUDED.section,
			collapsed = EXCLUDED.collapsed, deleted = EXCLUDED.deleted, field_ts = EXCLUDED.field_ts,
			done_on = EXCLUDED.done_on, logged = EXCLUDED.logged, color = EXCLUDED.color,
			rev = EXCLUDED.rev, updated_at = now()`,
		ws, n.ID, n.Parent, n.Sort, n.Text, n.Todo, n.Done, n.Doing, n.Priority, n.Due,
		n.Section, n.Collapsed, n.Deleted, raw, rev, n.DoneOn, n.Logged, n.Color)
	return err
}

type Changes struct {
	Nodes []Node `json:"nodes"`
	// Rev is the cursor to send as `since` next time.
	Rev  int64 `json:"rev"`
	More bool  `json:"more"`
}

// Pull returns nodes changed after `since`. A first sync (since = 0) skips
// tombstones. Reads run in one snapshot so the cursor is consistent.
func (s *Service) Pull(ctx context.Context, ws uuid.UUID, since int64, limit int) (Changes, error) {
	out := Changes{Nodes: []Node{}, Rev: since}
	err := pgx.BeginTxFunc(ctx, s.Pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		var wsRev int64
		if err := tx.QueryRow(ctx, `SELECT rev FROM workspaces WHERE id = $1`, ws).Scan(&wsRev); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `
			SELECT id, parent_id, sort_key, text, todo, done, doing, priority, to_char(due, 'YYYY-MM-DD'),
			       section, collapsed, to_char(done_on, 'YYYY-MM-DD'), logged, color, deleted, rev, updated_at
			FROM nodes
			WHERE workspace_id = $1 AND rev > $2 AND ($2 > 0 OR NOT deleted)
			ORDER BY rev LIMIT $3`, ws, since, limit+1)
		if err != nil {
			return err
		}
		nodes, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Node])
		if err != nil {
			return err
		}
		if len(nodes) > limit {
			out.Nodes, out.More = nodes[:limit], true
			out.Rev = nodes[limit-1].Rev
		} else {
			out.Nodes, out.Rev = nodes, wsRev
		}
		return nil
	})
	return out, err
}
