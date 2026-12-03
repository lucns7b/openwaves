ALTER TABLE events ADD COLUMN access_method TEXT;
ALTER TABLE events ADD COLUMN login_method TEXT;
ALTER TABLE events ADD COLUMN expires_at INTEGER;
ALTER TABLE events ADD COLUMN share_expires_at INTEGER;
ALTER TABLE events ADD COLUMN ip TEXT;
ALTER TABLE events ADD COLUMN ip_expires_at INTEGER;
ALTER TABLE events ADD COLUMN country TEXT;
ALTER TABLE events ADD COLUMN region TEXT;
ALTER TABLE events ADD COLUMN listened_seconds INTEGER;
ALTER TABLE events ADD COLUMN reason TEXT;
ALTER TABLE events ADD COLUMN session_audit_id TEXT;
CREATE INDEX events_by_session_audit_id ON events(session_audit_id) WHERE session_audit_id IS NOT NULL;
CREATE INDEX events_ip_expiry ON events(ip_expires_at) WHERE ip IS NOT NULL;

ALTER TABLE sessions ADD COLUMN access_method TEXT;
ALTER TABLE sessions ADD COLUMN audit_id TEXT;
ALTER TABLE google_intents ADD COLUMN access_method TEXT;
ALTER TABLE grants ADD COLUMN audit_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE grants ADD COLUMN audit_delta INTEGER NOT NULL DEFAULT 0;
ALTER TABLE grants ADD COLUMN audit_action TEXT;

DROP TRIGGER opened_session;
CREATE TRIGGER opened_session AFTER INSERT ON sessions BEGIN
  INSERT INTO events(share_id,kind,at,access_method,login_method,expires_at,share_expires_at,session_audit_id)
    SELECT NEW.share_id,'session_opened',unixepoch(),NEW.access_method,
      CASE mode WHEN 'code' THEN 'fixed' WHEN 'email' THEN 'otp' WHEN 'google' THEN 'google' END,
      NEW.expires,expires,NEW.audit_id
    FROM shares WHERE id=NEW.share_id;
  UPDATE shares SET otp_hash=NULL,otp_expires=NULL WHERE id=NEW.share_id AND mode='email';
END;

DROP TRIGGER first_play;
CREATE TRIGGER first_play AFTER INSERT ON grants BEGIN
  UPDATE shares SET plays=plays+1 WHERE id=NEW.share_id;
  INSERT INTO events(share_id,kind,at,track_id,access_method,expires_at)
    SELECT NEW.share_id,'play',NEW.started,NEW.track_id,access_method,expires
    FROM sessions WHERE hash=NEW.session_hash;
END;
DROP TRIGGER next_play;
CREATE TRIGGER next_play AFTER UPDATE OF id ON grants BEGIN
  UPDATE shares SET plays=plays+1 WHERE id=NEW.share_id;
  INSERT INTO events(share_id,kind,at,track_id,access_method,expires_at)
    SELECT NEW.share_id,'replay',NEW.started,NEW.track_id,access_method,expires
    FROM sessions WHERE hash=NEW.session_hash;
END;

CREATE TRIGGER grant_activity AFTER UPDATE OF audit_action ON grants
WHEN NEW.audit_action IS NOT NULL AND (NEW.audit_delta>0 OR NEW.audit_action<>'progress') BEGIN
  INSERT INTO events(share_id,kind,at,track_id,access_method,expires_at,listened_seconds)
    SELECT NEW.share_id,CASE NEW.audit_action WHEN 'progress' THEN 'listening' ELSE NEW.audit_action END,
      unixepoch(),NEW.track_id,access_method,expires,NULLIF(NEW.audit_delta,0)
    FROM sessions WHERE hash=NEW.session_hash;
END;
