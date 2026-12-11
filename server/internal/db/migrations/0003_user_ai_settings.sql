-- Bring your own key: each user's AI provider settings. The API key is
-- encrypted with the server's FORESTAR_SECRET_KEY (AES-256-GCM, bound to the
-- user id); only a short hint like "sk-…a1b2" is stored in the clear.
CREATE TABLE user_ai_settings (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  base_url        text NOT NULL,
  model           text NOT NULL,
  key_ciphertext  bytea NOT NULL,
  key_hint        text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
