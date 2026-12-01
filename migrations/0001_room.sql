CREATE TABLE shares (
  id TEXT PRIMARY KEY,
  workspace TEXT NOT NULL DEFAULT 'sunse7',
  recipient TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('link','code','email')),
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
  otp_expires INTEGER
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
CREATE TABLE storage_usage (id INTEGER PRIMARY KEY CHECK(id=1), bytes INTEGER NOT NULL);
INSERT INTO storage_usage VALUES (1,0);
CREATE TRIGGER reserve_bytes AFTER INSERT ON objects BEGIN
  UPDATE storage_usage SET bytes=bytes+NEW.size WHERE id=1;
END;
CREATE TRIGGER release_bytes AFTER DELETE ON objects BEGIN
  UPDATE storage_usage SET bytes=bytes-OLD.size WHERE id=1;
END;
CREATE TABLE operations (month TEXT PRIMARY KEY, count INTEGER NOT NULL);
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_room ON sessions(share_id,expires);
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
CREATE INDEX events_by_share ON events(share_id,id);
CREATE INDEX events_expiry ON events(at);
CREATE TRIGGER opened_session AFTER INSERT ON sessions BEGIN
  INSERT INTO events(share_id,kind,at) VALUES(NEW.share_id,'session_opened',unixepoch());
  UPDATE shares SET otp_hash=NULL,otp_expires=NULL WHERE id=NEW.share_id AND mode='email';
END;
CREATE TRIGGER first_play AFTER INSERT ON grants BEGIN
  UPDATE shares SET plays=plays+1 WHERE id=NEW.share_id;
  INSERT INTO events(share_id,kind,at,track_id) VALUES(NEW.share_id,'play',NEW.started,NEW.track_id);
END;
CREATE TRIGGER next_play AFTER UPDATE OF id ON grants BEGIN
  UPDATE shares SET plays=plays+1 WHERE id=NEW.share_id;
  INSERT INTO events(share_id,kind,at,track_id) VALUES(NEW.share_id,'replay',NEW.started,NEW.track_id);
END;
CREATE TABLE rate_windows (scope TEXT PRIMARY KEY, hits INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE INDEX rate_expiry ON rate_windows(until);
CREATE TABLE dev_mail (
  share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  expires INTEGER NOT NULL
);
