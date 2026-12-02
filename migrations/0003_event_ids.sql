-- An event ID must not be reused after removal, even if a browser retries a request.
DROP TRIGGER opened_session;
DROP TRIGGER first_play;
DROP TRIGGER next_play;
ALTER TABLE events RENAME TO events_previous;
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  track_id TEXT
);
INSERT INTO events(id,share_id,kind,at,track_id)
  SELECT id,share_id,kind,at,track_id FROM events_previous;
DROP TABLE events_previous;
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
