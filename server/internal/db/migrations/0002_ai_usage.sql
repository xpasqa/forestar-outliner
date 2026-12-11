-- Per-user daily AI usage, for quotas and cost tracking.
CREATE TABLE ai_usage (
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day                date NOT NULL,
  requests           integer NOT NULL DEFAULT 0,
  prompt_tokens      bigint NOT NULL DEFAULT 0,
  completion_tokens  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
