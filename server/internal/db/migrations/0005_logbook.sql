-- Logbook: the day a todo was completed, and whether it was logged out of the outline.
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS done_on date;
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS logged boolean NOT NULL DEFAULT false;
