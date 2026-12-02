-- Pin the first verified Google account when its session is recorded.
CREATE TRIGGER pin_google_subject AFTER INSERT ON sessions
WHEN NEW.google_subject_hash IS NOT NULL BEGIN
  UPDATE shares SET google_subject_hash=NEW.google_subject_hash
    WHERE id=NEW.share_id AND mode='google' AND google_subject_hash IS NULL;
END;
