-- Rebuild the invite tables to extend the mode CHECK. Copy with business triggers
-- disabled so existing grants, events, and reserved bytes are counted only once.
DROP TRIGGER reserve_bytes;
DROP TRIGGER release_bytes;
DROP TRIGGER opened_session;
DROP TRIGGER first_play;
DROP TRIGGER next_play;
ALTER TABLE shares RENAME TO shares_legacy;
ALTER TABLE tracks RENAME TO tracks_legacy;
ALTER TABLE objects RENAME TO objects_legacy;
ALTER TABLE sessions RENAME TO sessions_legacy;
ALTER TABLE grants RENAME TO grants_legacy;
ALTER TABLE events RENAME TO events_legacy;
ALTER TABLE dev_mail RENAME TO dev_mail_legacy;

CREATE TABLE shares (
  id TEXT PRIMARY KEY,
  workspace TEXT NOT NULL DEFAULT 'sunse7',
  recipient TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('link','code','email','google')),
  email TEXT,
  code_hash TEXT,
  token_hash TEXT NOT NULL,
  spec_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','active','revoked','deleting')),
  created INTEGER NOT NULL,
  expires INTEGER,
  max_plays INTEGER,
  plays INTEGER NOT NULL DEFAULT 0,
  max_sessions INTEGER NOT NULL,
  session_minutes INTEGER NOT NULL,
  allow_seek INTEGER NOT NULL,
  otp_hash TEXT,
  otp_expires INTEGER,
  google_subject_hash TEXT
);
CREATE TABLE tracks (
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  version TEXT NOT NULL,
  description TEXT NOT NULL,
  duration REAL NOT NULL,
  peaks TEXT NOT NULL,
  watermark TEXT NOT NULL UNIQUE,
  segments INTEGER NOT NULL,
  PRIMARY KEY (share_id,id)
);
CREATE TABLE objects (
  share_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  digest TEXT NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  lease_until INTEGER,
  PRIMARY KEY (share_id,track_id,name),
  FOREIGN KEY (share_id,track_id) REFERENCES tracks(share_id,id) ON DELETE CASCADE
);
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  google_subject_hash TEXT
);
CREATE TABLE grants (
  session_hash TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,
  share_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  id TEXT NOT NULL UNIQUE,
  previous_id TEXT,
  last_segment INTEGER NOT NULL DEFAULT -1,
  started INTEGER NOT NULL,
  PRIMARY KEY(session_hash,track_id),
  FOREIGN KEY (share_id,track_id) REFERENCES tracks(share_id,id) ON DELETE CASCADE
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  track_id TEXT
);
CREATE TABLE dev_mail (
  share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  expires INTEGER NOT NULL
);

INSERT INTO shares(id,workspace,recipient,mode,email,code_hash,token_hash,spec_hash,state,created,expires,max_plays,plays,max_sessions,session_minutes,allow_seek,otp_hash,otp_expires)
  SELECT id,workspace,recipient,mode,email,code_hash,token_hash,spec_hash,state,created,expires,max_plays,plays,max_sessions,session_minutes,allow_seek,otp_hash,otp_expires FROM shares_legacy;
INSERT INTO tracks SELECT * FROM tracks_legacy;
INSERT INTO objects SELECT * FROM objects_legacy;
INSERT INTO sessions(hash,share_id,expires) SELECT hash,share_id,expires FROM sessions_legacy;
INSERT INTO grants SELECT * FROM grants_legacy;
INSERT INTO events SELECT * FROM events_legacy;
INSERT INTO dev_mail SELECT * FROM dev_mail_legacy;

DROP TABLE grants_legacy;
DROP TABLE objects_legacy;
DROP TABLE tracks_legacy;
DROP TABLE sessions_legacy;
DROP TABLE events_legacy;
DROP TABLE dev_mail_legacy;
DROP TABLE shares_legacy;

CREATE INDEX sessions_room ON sessions(share_id,expires);
CREATE INDEX events_by_share ON events(share_id,id);
CREATE INDEX events_expiry ON events(at);
CREATE TRIGGER reserve_bytes AFTER INSERT ON objects BEGIN
  UPDATE storage_usage SET bytes=bytes+NEW.size WHERE id=1;
END;
CREATE TRIGGER release_bytes AFTER DELETE ON objects BEGIN
  UPDATE storage_usage SET bytes=bytes-OLD.size WHERE id=1;
END;
CREATE TRIGGER google_session_identity BEFORE INSERT ON sessions
WHEN EXISTS (SELECT 1 FROM shares WHERE id=NEW.share_id AND mode='google'
  AND (NEW.google_subject_hash IS NULL OR (google_subject_hash IS NOT NULL AND google_subject_hash<>NEW.google_subject_hash))) BEGIN
  SELECT RAISE(ABORT,'google_session_identity_required');
END;
CREATE TRIGGER opened_session AFTER INSERT ON sessions BEGIN
  INSERT INTO events(share_id,kind,at) VALUES(NEW.share_id,'session_opened',unixepoch());
  UPDATE shares SET otp_hash=NULL,otp_expires=NULL WHERE id=NEW.share_id AND mode='email';
  UPDATE shares SET google_subject_hash=NEW.google_subject_hash
    WHERE id=NEW.share_id AND mode='google' AND google_subject_hash IS NULL;
END;
CREATE TRIGGER first_play AFTER INSERT ON grants BEGIN
  UPDATE shares SET plays=plays+1 WHERE id=NEW.share_id;
  INSERT INTO events(share_id,kind,at,track_id) VALUES(NEW.share_id,'play',NEW.started,NEW.track_id);
END;
CREATE TRIGGER next_play AFTER UPDATE OF id ON grants BEGIN
  UPDATE shares SET plays=plays+1 WHERE id=NEW.share_id;
  INSERT INTO events(share_id,kind,at,track_id) VALUES(NEW.share_id,'replay',NEW.started,NEW.track_id);
END;

CREATE TABLE google_intents (
  state_hash TEXT PRIMARY KEY,
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  invite_hash TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  nonce_hash TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX google_intents_expiry ON google_intents(expires);
CREATE INDEX google_intents_share ON google_intents(share_id);
