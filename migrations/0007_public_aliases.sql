ALTER TABLE shares ADD COLUMN public_alias TEXT;

CREATE UNIQUE INDEX shares_public_alias ON shares(public_alias) WHERE public_alias IS NOT NULL;

ALTER TABLE google_intents ADD COLUMN room_alias TEXT;
