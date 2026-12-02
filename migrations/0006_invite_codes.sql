ALTER TABLE shares ADD COLUMN invite_code_hash TEXT;

CREATE UNIQUE INDEX shares_invite_code ON shares(invite_code_hash) WHERE invite_code_hash IS NOT NULL;
