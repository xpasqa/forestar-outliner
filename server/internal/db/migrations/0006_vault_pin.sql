-- Vault PIN: a 6-digit PIN that opens the user's Vault trunk in the apps.
-- (A view lock for now; the Vault's notes are not yet end-to-end encrypted.)
CREATE TABLE IF NOT EXISTS user_vault (
  user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pin_hash     text NOT NULL,
  failed       int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
