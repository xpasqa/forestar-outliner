-- Email + password accounts (argon2id). Accounts created by the old
-- magic-link sign-in have no password yet and cannot sign in until one is set.
ALTER TABLE users ADD COLUMN password_hash text;
