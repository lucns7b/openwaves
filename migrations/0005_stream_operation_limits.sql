CREATE TABLE stream_operations (
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (share_id, month)
);
CREATE INDEX stream_operations_by_month ON stream_operations(month);

CREATE TRIGGER count_first_stream_operation AFTER INSERT ON stream_operations BEGIN
  INSERT INTO operations(month,count) VALUES(NEW.month,1)
    ON CONFLICT(month) DO UPDATE SET count=count+1;
END;
CREATE TRIGGER count_next_stream_operation AFTER UPDATE OF count ON stream_operations BEGIN
  UPDATE operations SET count=count+1 WHERE month=NEW.month;
END;
