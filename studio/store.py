import base64
import contextlib
import datetime as dt
import hashlib
import hmac
import os
import re
from pathlib import Path
import secrets
import sqlite3
import uuid


PACKAGE = Path(__file__).parent


class Invalid(ValueError):
    pass


def uid():
    return str(uuid.uuid4())


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def private_path(path):
    path = Path(path).expanduser().resolve()
    sync_roots = [Path(v).resolve() for k, v in os.environ.items() if k.lower().startswith("onedrive") and v]
    if any(path.is_relative_to(root) for root in sync_roots) or any(p.casefold().startswith("onedrive") for p in path.parts):
        raise Invalid("Escolha uma pasta privada fora do OneDrive.")
    return path


def home_path():
    base = os.environ.get("LOCALAPPDATA") or (Path.home() / ".local" / "share")
    return private_path(os.environ.get("OPENWAVES_HOME", Path(base) / "OpenWaves"))


def ensure_secret(path, content):
    try:
        with path.open("x", encoding="utf-8") as file:
            os.chmod(path, 0o600)
            file.write(content)
    except FileExistsError:
        pass


def credentials(home):
    login = (home / "admin-login.txt").read_bytes().strip()
    links = (home / "keys" / "links.hex").read_bytes().strip()
    if not re.fullmatch(rb"[A-Za-z0-9_-]{40}", login) or not re.fullmatch(rb"[0-9a-fA-F]{64}", links):
        raise Invalid("Credencial privada danificada. Restaure o backup do estúdio.")
    return hashlib.sha256(login).digest(), bytes.fromhex(links.decode("ascii"))


class Store:
    def __init__(self, home):
        self.home = private_path(home)
        for sub in ("", "originals", "keys", "temp", "marked-copies"):
            (self.home / sub).mkdir(parents=True, exist_ok=True, mode=0o700)
        self.database = self.home / "studio.sqlite3"
        if self.database.exists() and not all((self.home / name).is_file() for name in ("admin-login.txt","keys/links.hex")):
            raise Invalid("Credencial privada ausente. Restaure o backup do estúdio.")
        ensure_secret(self.home / "keys" / "links.hex", secrets.token_hex(32))
        ensure_secret(self.home / "admin-login.txt", secrets.token_urlsafe(30))
        self.login, self.link_key = credentials(self.home)
        with self.connect() as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version > 2:
                raise Invalid("O banco foi criado em uma versão mais recente.")
            db.executescript((PACKAGE / "schema.sql").read_text(encoding="utf8"))
            if version == 1:
                db.executescript("""
                    BEGIN IMMEDIATE;
                    ALTER TABLE history RENAME TO history_previous;
                    CREATE TABLE history(id INTEGER PRIMARY KEY AUTOINCREMENT,action TEXT NOT NULL,resource TEXT NOT NULL,created TEXT NOT NULL);
                    INSERT INTO history SELECT * FROM history_previous;
                    DROP TABLE history_previous;
                    PRAGMA user_version=2;
                    COMMIT;
                """)
            elif version == 0:
                db.execute("PRAGMA user_version=2")
            db.execute("CREATE INDEX IF NOT EXISTS history_by_created ON history(created)")
            self.prune_history(db)
        self.recover_audio_deletions()

    def recover_audio_deletions(self):
        staging = self.home / "pending-delete"
        if not staging.is_dir():
            return
        with self.connect() as db:
            for kind in ("originals", "previews"):
                folder = staging / kind
                if not folder.is_dir():
                    continue
                for path in folder.iterdir():
                    if not path.is_file():
                        continue
                    original = self.home / kind / path.name
                    if db.execute("SELECT 1 FROM versions WHERE id=?", (path.stem,)).fetchone() and not original.exists():
                        original.parent.mkdir(mode=0o700, exist_ok=True)
                        path.rename(original)
                    else:
                        with contextlib.suppress(OSError):
                            path.unlink()

    @contextlib.contextmanager
    def stage_audio_deletion(self, paths):
        moved = []
        try:
            for path in paths:
                staged = self.home / "pending-delete" / path.parent.name / path.name
                staged.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                try:
                    path.rename(staged)
                except FileNotFoundError:
                    continue
                moved.append((staged, path))
            yield
        except BaseException:
            for staged, path in reversed(moved):
                staged.rename(path)
            raise
        else:
            for staged, _ in moved:
                with contextlib.suppress(OSError):
                    staged.unlink(missing_ok=True)

    def valid_login(self, supplied):
        return isinstance(supplied, str) and hmac.compare_digest(self.login, hashlib.sha256(supplied.encode()).digest())

    def token(self, share_id):
        return hmac.new(self.link_key, share_id.encode("ascii"), hashlib.sha256).hexdigest()

    def invite_code(self, share_id):
        digest = hmac.digest(self.link_key, ("invite-code:" + share_id).encode("ascii"), "sha256")
        return base64.b32encode(digest[:10]).decode("ascii").translate(
            str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"))

    def fixed_code(self, share_id):
        digest = hmac.digest(self.link_key, ("fixed-code:" + share_id).encode("ascii"), "sha256")
        return digest[:10].hex().upper()

    def manual_code_fingerprint(self, share_id, code):
        return hmac.digest(self.link_key, ("manual-code:" + share_id + ":" + code).encode(), "sha256")

    @contextlib.contextmanager
    def connect(self, database=None):
        db = sqlite3.connect(database or self.database, timeout=20)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def rows(self, sql, params=()):
        with self.connect() as db:
            return [dict(row) for row in db.execute(sql, params)]

    def one(self, sql, params=()):
        rows = self.rows(sql, params)
        if not rows:
            raise Invalid("Registro não encontrado.")
        return rows[0]

    def log(self, db, action, resource=""):
        db.execute("INSERT INTO history(action,resource,created) VALUES (?,?,?)", (action, resource, now()))

    def prune_history(self, db):
        db.execute("""DELETE FROM history WHERE created < strftime('%Y-%m-%dT%H:%M:%fZ','now',
            '-' || (SELECT value FROM settings WHERE key='retention') || ' days')""")
