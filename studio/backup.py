import contextlib
import hashlib
import os
from pathlib import Path, PurePosixPath
import shutil
import sqlite3
import stat
import tempfile
import zipfile

from .store import Invalid, credentials, private_path


def acceptable(name):
    path = PurePosixPath(name)
    return (name == path.as_posix() and not path.is_absolute() and ".." not in path.parts and
            not any(c in name for c in ("\\",":","\0")) and
            (name in {"studio.sqlite3","admin-login.txt"} or
             (len(path.parts)>1 and path.parts[0] in {"keys","originals","packages","marked-copies"})))


@contextlib.contextmanager
def instance_lock(home):
    home.mkdir(parents=True,exist_ok=True,mode=0o700)
    with (home / ".studio.lock").open("a+b") as file:
        try:
            if os.name == "nt":
                import msvcrt
                file.seek(0)
                msvcrt.locking(file.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(file,fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise Invalid("O estúdio está aberto. Use o backup no painel ou encerre o estúdio para usar a CLI.") from None
        yield


def backup(store,destination):
    destination = private_path(destination)
    destination.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    if destination.is_relative_to(store.home) and not destination.is_relative_to(store.home / "backups"):
        raise Invalid("Use a pasta backups ou um destino externo aos dados do estúdio.")
    created = False
    try:
        with destination.open("xb") as file, tempfile.TemporaryDirectory(dir=store.home / "temp") as tmp:
            created = True
            os.chmod(destination,0o600)
            snapshot = Path(tmp) / "studio.sqlite3"
            with store.connect() as src, contextlib.closing(sqlite3.connect(snapshot)) as dst:
                src.backup(dst)
            with zipfile.ZipFile(file,"w",allowZip64=True) as z:
                z.write(snapshot,"studio.sqlite3")
                z.write(store.home / "admin-login.txt","admin-login.txt")
                for directory in ("keys","originals","packages"):
                    for path in sorted((store.home / directory).rglob("*")):
                        if path.is_symlink() or not path.resolve().is_relative_to(store.home):
                            raise Invalid("O backup encontrou um vínculo simbólico nos dados.")
                        if path.is_file():
                            z.write(path,path.relative_to(store.home).as_posix())
                with contextlib.closing(sqlite3.connect(snapshot)) as db:
                    for (ident,) in db.execute("SELECT id FROM marked_copies"):
                        name = f"marked-copies/{ident}.wav"
                        path = store.home / name
                        if path.is_symlink() or not path.resolve().is_relative_to(store.home / "marked-copies"):
                            raise Invalid("O backup encontrou um vínculo simbólico nos dados.")
                        z.write(path, name)
        return destination
    except BaseException:
        if created:
            destination.unlink(missing_ok=True)
        raise


def restore(archive,home):
    archive,home = private_path(archive),private_path(home)
    if home.exists():
        raise Invalid("A recuperação requer uma nova pasta de dados.")
    home.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=home.parent) as temporary:
        stage = Path(temporary) / "recovered"
        stage.mkdir(mode=0o700)
        with zipfile.ZipFile(archive) as z:
            names = set()
            for item in z.infolist():
                name = item.filename
                if not acceptable(name) or name.casefold() in names or stat.S_ISLNK(item.external_attr >> 16):
                    raise Invalid("Nome de arquivo inesperado no backup.")
                names.add(name.casefold())
                path = stage.joinpath(*PurePosixPath(name).parts)
                path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
                with z.open(item) as src,path.open("xb") as dst:
                    os.chmod(path,0o600)
                    shutil.copyfileobj(src,dst)
            if not {"studio.sqlite3","admin-login.txt","keys/links.hex"} <= names:
                raise Invalid("O backup está incompleto.")
        credentials(stage)
        with contextlib.closing(sqlite3.connect(stage / "studio.sqlite3")) as db:
            if (db.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchone()
                    or db.execute("PRAGMA user_version").fetchone()[0] not in (1, 2)):
                raise Invalid("O banco recuperado não passou na verificação de integridade.")
            copies_table = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='marked_copies'").fetchone()
            copies = db.execute("SELECT id,sha256 FROM marked_copies").fetchall() if copies_table else []
            if copies or db.execute("SELECT 1 FROM share_tracks WHERE watermark IS NOT NULL LIMIT 1").fetchone():
                if not {"keys/payload-hmac.key", "keys/audiowmark.key"} <= names:
                    raise Invalid("O backup não contém as chaves das cópias marcadas.")
            for version,suffix,digest in db.execute("SELECT id,suffix,sha256 FROM versions"):
                path = stage / "originals" / (version + suffix)
                if not path.resolve().is_relative_to(stage / "originals") or not path.is_file():
                    raise Invalid("O backup não contém todos os originais cadastrados.")
                with path.open("rb") as original:
                    if hashlib.file_digest(original, "sha256").hexdigest() != digest:
                        raise Invalid("O SHA-256 de um original diverge do catálogo.")
            for ident, digest in copies:
                path = stage / "marked-copies" / (ident + ".wav")
                if not path.resolve().is_relative_to(stage / "marked-copies") or not path.is_file():
                    raise Invalid("O backup não contém todas as cópias rastreáveis.")
                with path.open("rb") as marked:
                    if hashlib.file_digest(marked, "sha256").hexdigest() != digest:
                        raise Invalid("O SHA-256 de uma cópia rastreável diverge do catálogo.")
        stage.rename(home)
