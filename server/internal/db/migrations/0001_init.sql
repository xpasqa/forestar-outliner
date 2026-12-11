CREATE TABLE users (
  id          uuid PRIMARY KEY,
  email       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Magic-link tokens. Only the SHA-256 hash is stored.
CREATE TABLE login_tokens (
  token_hash  bytea PRIMARY KEY,
  email       text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX login_tokens_expires ON login_tokens (expires_at);

-- Session tokens. Only the SHA-256 hash is stored.
CREATE TABLE sessions (
  token_hash    bytea PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  user_agent    text NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expires ON sessions (expires_at);

CREATE TABLE workspaces (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  rev         bigint NOT NULL DEFAULT 0,  -- change counter; every node write takes the next value
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user ON workspace_members (user_id);

-- One row per bullet. Position is parent_id + sort_key (fractional index), so
-- concurrent inserts and moves never fight over a shared children array.
-- parent_id = 'root' marks a first-level bullet (a project).
CREATE TABLE nodes (
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id            text NOT NULL,
  parent_id     text NOT NULL DEFAULT 'root',
  sort_key      text NOT NULL DEFAULT '',
  text          text NOT NULL DEFAULT '',
  todo          boolean NOT NULL DEFAULT false,
  done          boolean NOT NULL DEFAULT false,
  doing         boolean NOT NULL DEFAULT false,
  priority      smallint CHECK (priority BETWEEN 1 AND 4),
  due           date,
  section       boolean NOT NULL DEFAULT false,
  collapsed     boolean NOT NULL DEFAULT false,
  deleted       boolean NOT NULL DEFAULT false,
  field_ts      jsonb NOT NULL DEFAULT '{}',  -- HLC of the last accepted write, per field
  rev           bigint NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX nodes_changes ON nodes (workspace_id, rev);
CREATE INDEX nodes_children ON nodes (workspace_id, parent_id) WHERE NOT deleted;

-- Ops already applied, so a retried push is harmless.
CREATE TABLE applied_ops (
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  op_id         text NOT NULL,
  applied_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, op_id)
);
CREATE INDEX applied_ops_age ON applied_ops (applied_at);
