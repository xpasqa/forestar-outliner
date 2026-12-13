-- A trunk's chosen colour (a palette name like "teal"); NULL = automatic.
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS color text;
