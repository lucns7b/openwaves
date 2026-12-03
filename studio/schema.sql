PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
INSERT OR IGNORE INTO settings VALUES ('workspace','sunse7'),('brand','SUNSE7'),('retention','90');
CREATE TABLE IF NOT EXISTS demos(id TEXT PRIMARY KEY,workspace TEXT NOT NULL DEFAULT 'sunse7',title TEXT NOT NULL,description TEXT NOT NULL,created TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,demo_id TEXT NOT NULL REFERENCES demos(id) ON DELETE CASCADE,label TEXT NOT NULL,created TEXT NOT NULL,suffix TEXT NOT NULL,duration REAL NOT NULL,sha256 TEXT NOT NULL,peaks TEXT NOT NULL,UNIQUE(demo_id,label));
CREATE TABLE IF NOT EXISTS demo_primary_versions(demo_id TEXT PRIMARY KEY REFERENCES demos(id) ON DELETE CASCADE,version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS playlists(id TEXT PRIMARY KEY,workspace TEXT NOT NULL DEFAULT 'sunse7',title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS playlist_items(playlist_id TEXT REFERENCES playlists(id) ON DELETE CASCADE,demo_id TEXT REFERENCES demos(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(playlist_id,demo_id));
CREATE TABLE IF NOT EXISTS recipients(id TEXT PRIMARY KEY,workspace TEXT NOT NULL DEFAULT 'sunse7',name TEXT NOT NULL,email TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shares(id TEXT PRIMARY KEY,workspace TEXT NOT NULL DEFAULT 'sunse7',recipient_id TEXT NOT NULL REFERENCES recipients(id),recipient TEXT NOT NULL,email TEXT NOT NULL,mode TEXT NOT NULL,expires_at TEXT,max_plays INTEGER,max_sessions INTEGER NOT NULL,session_minutes INTEGER NOT NULL,allow_seek INTEGER NOT NULL,created TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft');
CREATE TABLE IF NOT EXISTS share_tracks(share_id TEXT REFERENCES shares(id),version_id TEXT REFERENCES versions(id),position INTEGER NOT NULL,watermark TEXT UNIQUE,PRIMARY KEY(share_id,version_id));
CREATE TABLE IF NOT EXISTS share_public_aliases(share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,alias TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS share_fixed_codes(share_id TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,manual_fingerprint BLOB);
CREATE TABLE IF NOT EXISTS marked_copies (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL,
    title TEXT NOT NULL,
    label TEXT NOT NULL,
    destination TEXT NOT NULL,
    created TEXT NOT NULL,
    watermark TEXT NOT NULL UNIQUE,
    sha256 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS marked_copies_by_date ON marked_copies(created DESC,id DESC);
CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY AUTOINCREMENT,action TEXT NOT NULL,resource TEXT NOT NULL,created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS shares_by_recipient ON shares(recipient_id);
CREATE INDEX IF NOT EXISTS share_tracks_by_version ON share_tracks(version_id);
CREATE INDEX IF NOT EXISTS playlist_items_by_demo ON playlist_items(demo_id);
CREATE INDEX IF NOT EXISTS primary_versions_by_version ON demo_primary_versions(version_id);
CREATE TABLE IF NOT EXISTS workspace_artwork (kind TEXT PRIMARY KEY CHECK(kind IN ('login','room')), image BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS track_artwork (id TEXT PRIMARY KEY REFERENCES demos(id) ON DELETE CASCADE, image BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS playlist_artwork (id TEXT PRIMARY KEY REFERENCES playlists(id) ON DELETE CASCADE, image BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS invite_artwork (
    share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL,
    name TEXT NOT NULL CHECK(name IN ('cover.webp','playlist.webp')),
    image BLOB NOT NULL,
    PRIMARY KEY(share_id,track_id,name)
);
