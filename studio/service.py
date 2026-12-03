from contextlib import nullcontext
import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import threading
import time

from .cloud import Cloud, Offline
from .artwork import normalize
from .store import Invalid, Store, now, uid


AUDIO_TYPES = {".wav", ".flac", ".mp3", ".aif", ".aiff", ".ogg", ".opus", ".m4a", ".aac"}
ARTWORK_TABLES = {"track":"track_artwork", "playlist":"playlist_artwork"}
PUBLIC_ALIAS = re.compile(r"(?=[a-z0-9-]{8,71}$)[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{6}")
COPY_ID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")


def public_alias(response):
    alias = response.get("publicAlias") if isinstance(response, dict) else None
    if not isinstance(alias, str) or not PUBLIC_ALIAS.fullmatch(alias):
        raise Offline("A distribuição não retornou um endereço de convite válido.")
    return alias


def field(data, key, limit=180, optional=False):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value.strip()) > limit or (not optional and not value.strip()):
        raise Invalid("Revise os campos obrigatórios e o tamanho dos textos.")
    return value.strip()


def count(data, key, low, high, optional=False):
    value = data.get(key)
    if optional and (value == "" or value is None):
        return None
    if isinstance(value, bool) or not re.fullmatch(r"[0-9]{1,8}", str(value)) or not low <= int(value) <= high:
        raise Invalid(f"O campo {key} aceita valores de {low} a {high}.")
    return int(value)


def choices(data, key, optional=False):
    values = data.get(key, [])
    if (not isinstance(values, list) or len(values) > 100 or (not optional and not values)
            or any(not isinstance(i, str) or len(i) != 36 for i in values)):
        raise Invalid("Selecione itens válidos na biblioteca.")
    return list(dict.fromkeys(values))


def email_address(data):
    email = field(data, "email", 254, True)
    if email and not re.fullmatch(r"[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+", email):
        raise Invalid("Informe um e-mail válido.")
    return email


class Media:
    def __getattr__(self, name):
        from audio import pipeline
        return getattr(pipeline, name)


class Studio:
    def __init__(self, home, cloud=None, media=None):
        self.store = Store(home)
        self.cloud = cloud or Cloud()
        self.media = media or Media()
        self.lock = threading.RLock()
        self.publishing = None
        self.export_lock = threading.Lock()
        self.history_lock = threading.Lock()
        self.next_history_prune = time.monotonic() + 3600

    def state(self, include_checksums=True, sections=None):
        if (sections is None or "history" in sections) and time.monotonic() >= self.next_history_prune and self.history_lock.acquire(blocking=False):
            try:
                if time.monotonic() >= self.next_history_prune:
                    with self.store.connect() as db:
                        self.store.prune_history(db)
                    self.next_history_prune = time.monotonic() + 3600
            finally:
                self.history_lock.release()
        with self.store.connect() as db:
            db.execute("BEGIN")

            def rows(sql):
                return [dict(row) for row in db.execute(sql)]

            version_columns = "id,demo_id,label,created,duration" + (",sha256" if include_checksums else "")
            queries = {
                "settings": "SELECT * FROM settings",
                "demos": """SELECT d.*, p.version_id AS primary_version_id FROM demos d
                    LEFT JOIN demo_primary_versions p ON p.demo_id=d.id ORDER BY d.created DESC, d.rowid DESC""",
                "versions": f"SELECT {version_columns} FROM versions ORDER BY created DESC, rowid DESC",
                "playlists": "SELECT * FROM playlists ORDER BY title",
                "playlistItems": "SELECT * FROM playlist_items ORDER BY position",
                "recipients": "SELECT * FROM recipients ORDER BY name",
                "shares": "SELECT * FROM shares ORDER BY created DESC, rowid DESC",
                "shareTracks": "SELECT share_id,version_id,position FROM share_tracks ORDER BY share_id,position",
                "history": """SELECT id, CASE action
                    WHEN 'Demo restaurada' THEN 'Faixa restaurada'
                    WHEN 'Demo arquivada' THEN 'Faixa arquivada'
                    ELSE action END AS action, resource, created FROM history ORDER BY id DESC LIMIT 200""",
                "artwork": """SELECT kind,'' AS id FROM workspace_artwork
                    UNION ALL SELECT 'track',id FROM track_artwork
                    UNION ALL SELECT 'playlist',id FROM playlist_artwork""",
            }
            if sections is not None and not sections <= queries.keys():
                raise Invalid("Seção desconhecida do estúdio.")
            result = {name: rows(sql) for name,sql in queries.items() if sections is None or name in sections}
            if "settings" in result:
                result["settings"] = {row["key"]:row["value"] for row in result["settings"]}
            return result

    def get_artwork(self, kind, ident=""):
        if kind in {"login", "room"}:
            sql, ident = "SELECT image FROM workspace_artwork WHERE kind=?", kind
        elif kind in ARTWORK_TABLES:
            sql = f"SELECT image FROM {ARTWORK_TABLES[kind]} WHERE id=?"
        else:
            return None
        with self.store.connect() as db:
            row = db.execute(sql,(ident,)).fetchone()
            return row["image"] if row else None

    def set_artwork(self, kind, ident, data):
        image = normalize(data) if data is not None else None
        with self.lock, self.store.connect() as db:
            if kind in {"login", "room"}:
                table, key, ident = "workspace_artwork", "kind", kind
                if kind == "room":
                    if image is None:
                        self.cloud.call("DELETE","branding")
                    else:
                        with tempfile.TemporaryFile() as file:
                            file.write(image)
                            file.seek(0)
                            self.cloud.call("PUT","branding",file=file)
            elif kind in ARTWORK_TABLES:
                table, key = ARTWORK_TABLES[kind], "id"
                owner = "demos" if kind == "track" else "playlists"
                if not db.execute(f"SELECT 1 FROM {owner} WHERE id=?", (ident,)).fetchone():
                    raise Invalid("A faixa ou playlist não está disponível.")
            else:
                raise Invalid("Tipo de capa inválido.")
            if image is None:
                db.execute(f"DELETE FROM {table} WHERE {key}=?", (ident,))
            else:
                db.execute(f"""INSERT INTO {table} ({key},image) VALUES (?,?)
                            ON CONFLICT({key}) DO UPDATE SET image=excluded.image""",(ident,image))
        return {}

    def import_audio(self, source, data, checksum=None):
        label = field(data, "label", 80)
        demo = data.get("demo_id") or None
        if demo:
            self.store.one("SELECT id FROM demos WHERE id=? AND archived=0", (demo,))
        else:
            title = field(data, "title")
            description = field(data, "description", 1500, True)
        info = self.media.inspect_audio(source, sha256=checksum) if checksum else self.media.inspect_audio(source)
        version = uid()
        dest = self.store.home / "originals" / (version + source.suffix)
        with self.lock:
            try:
                with self.store.connect() as db:
                    if not demo:
                        demo = uid()
                        db.execute("INSERT INTO demos(id,title,description,created) VALUES(?,?,?,?)", (demo,title,description,now()))
                    elif not db.execute("SELECT 1 FROM demos WHERE id=? AND archived=0", (demo,)).fetchone():
                        raise Invalid("A faixa está arquivada.")
                    db.execute("INSERT INTO versions VALUES(?,?,?,?,?,?,?,?)",
                               (version,demo,label,now(),source.suffix,info["duration"],info["sha256"],json.dumps(info["peaks"])))
                    source.rename(dest)
                    self.store.log(db, "Versão importada", version)
            except Exception:
                dest.unlink(missing_ok=True)
                raise
        return {"id": version}

    def demo_action(self, data):
        ident = field(data, "id")
        with self.lock:
            if data.get("action") == "delete":
                self.delete_audio("demos", ident)
                return {}
            if data.get("action") == "archive":
                demo = self.store.one("SELECT * FROM demos WHERE id=?", (ident,))
                with self.store.connect() as db:
                    db.execute("UPDATE demos SET archived=? WHERE id=?", (int(not demo["archived"]),ident))
                    self.store.log(db, "Faixa restaurada" if demo["archived"] else "Faixa arquivada", ident)
                return {}
            raise Invalid("Ação desconhecida.")

    def edit_track(self, data):
        ident, title = field(data, "id"), field(data, "title")
        with self.lock, self.store.connect() as db:
            track = db.execute("SELECT title,description FROM demos WHERE id=?", (ident,)).fetchone()
            if not track:
                raise Invalid("Faixa não encontrada.")
            description = field(data, "description", 1500, True) if "description" in data else track["description"]
            if (title, description) != tuple(track):
                # The Worker keeps the original publication metadata when a draft resumes.
                pending = db.execute("""SELECT 1 FROM share_tracks t
                    JOIN versions v ON v.id=t.version_id JOIN shares s ON s.id=t.share_id
                    WHERE v.demo_id=? AND (s.id=? OR (s.status='draft' AND t.watermark IS NOT NULL)) LIMIT 1""",
                    (ident, self.publishing)).fetchone()
                if pending:
                    raise Invalid("Conclua ou revogue a publicação pendente desta faixa antes de editar.")
                db.execute("UPDATE demos SET title=?,description=? WHERE id=?", (title, description, ident))
                self.store.log(db, "Faixa editada", ident)
        return {"id": ident}

    def set_primary_version(self, data):
        demo_id, version_id = field(data, "demo"), field(data, "version")
        with self.lock, self.store.connect() as db:
            if not db.execute("SELECT 1 FROM versions WHERE demo_id=? AND id=?", (demo_id, version_id)).fetchone():
                raise Invalid("Escolha uma versão desta faixa.")
            db.execute("""INSERT INTO demo_primary_versions(demo_id,version_id) VALUES(?,?)
                ON CONFLICT(demo_id) DO UPDATE SET version_id=excluded.version_id""", (demo_id, version_id))
        return {"id": version_id}

    def delete_audio(self, kind, ident):
        column = "demo_id" if kind == "demos" else "id"
        with self.store.connect() as db:
            versions = db.execute(f"SELECT id,demo_id,suffix FROM versions WHERE {column}=?", (ident,)).fetchall()
            if db.execute(f"""SELECT 1 FROM share_tracks t JOIN versions v ON t.version_id=v.id
                              WHERE v.{column}=?""", (ident,)).fetchone():
                raise Invalid("Exclua os convites vinculados antes de apagar o áudio.")
            if kind == "versions" and versions and db.execute(
                "SELECT COUNT(*) FROM versions WHERE demo_id=?", (versions[0]["demo_id"],)
            ).fetchone()[0] == 1:
                raise Invalid("Esta é a única versão. Para removê-la, exclua a faixa.")
            paths = []
            for version in versions:
                paths.extend((self.store.home / "originals" / (version["id"] + version["suffix"]),
                              self.store.home / "previews" / (version["id"] + ".mp3")))
            with self.store.stage_audio_deletion(paths):
                db.execute(f"DELETE FROM {kind} WHERE id=?", (ident,))
                db.commit()

    def delete_invite(self, ident):
        self.check_not_publishing(ident)
        with self.store.connect() as db:
            if not db.execute("UPDATE shares SET status='deleting' WHERE id=?", (ident,)).rowcount:
                return
        for _ in range(128):
            if self.cloud.call("DELETE", "shares/" + ident).get("deleted") is True:
                break
        else:
            raise Offline("A exclusão está incompleta. Tente novamente para continuar.")
        package = self.store.home / "packages" / ident
        if package.exists():
            shutil.rmtree(package)
        with self.store.connect() as db:
            db.execute("DELETE FROM share_tracks WHERE share_id=?", (ident,))
            db.execute("DELETE FROM shares WHERE id=?", (ident,))

    def delete(self, data):
        kind = field(data, "kind")
        if kind in {"history", "events"}:
            raw = data.get("ids")
            if not isinstance(raw, list) or not 1 <= len(raw) <= 200:
                raise Invalid("Selecione de 1 a 200 registros.")
            ids = list(dict.fromkeys(count({"id": i}, "id", 1, 99999999) for i in raw))
            with self.lock:
                if kind == "history":
                    with self.store.connect() as db:
                        db.executemany("DELETE FROM history WHERE id=?", ((i,) for i in ids))
                else:
                    share = self._share(field(data, "shareId"))
                    self.cloud.call("DELETE", "shares/" + share["id"] + "/events", {"ids": ids})
            return {"deleted": [str(i) for i in ids], "failed": {}}
        if kind not in {"demos", "versions", "shares", "playlists", "recipients"}:
            raise Invalid("Tipo de registro inválido.")
        ids = choices(data, "ids")
        deleted, failed = [], {}
        for ident in ids:
            try:
                with self.lock:
                    if kind == "shares":
                        self.delete_invite(ident)
                    elif kind in {"demos", "versions"}:
                        self.delete_audio(kind, ident)
                    else:
                        with self.store.connect() as db:
                            if kind == "recipients" and db.execute(
                                "SELECT 1 FROM shares WHERE recipient_id=?", (ident,)
                            ).fetchone():
                                raise Invalid("Exclua os convites vinculados antes de apagar o destinatário.")
                            db.execute(f"DELETE FROM {kind} WHERE id=?", (ident,))
                deleted.append(ident)
            except (Invalid, Offline) as error:
                failed[ident] = str(error)
            except OSError:
                failed[ident] = "Não foi possível remover um arquivo local. Tente novamente."
        return {"deleted": deleted, "failed": failed}

    def recipient(self, data):
        name, email, ident = field(data,"name"), email_address(data), uid()
        with self.lock, self.store.connect() as db:
            db.execute("INSERT INTO recipients(id,name,email) VALUES(?,?,?)", (ident,name,email))
            self.store.log(db, "Destinatário adicionado", ident)
        return {"id": ident}

    def edit_recipient(self, data):
        ident, name = field(data, "id"), field(data, "name")
        with self.lock, self.store.connect() as db:
            recipient = db.execute("SELECT name,email FROM recipients WHERE id=?", (ident,)).fetchone()
            if not recipient:
                raise Invalid("Destinatário não encontrado.")
            email = email_address(data) if "email" in data else recipient["email"]
            if (name, email) != tuple(recipient):
                db.execute("UPDATE recipients SET name=?,email=? WHERE id=?", (name, email, ident))
                self.store.log(db, "Destinatário editado", ident)
        return {"id": ident}

    def add_recipient_email(self, data):
        ident, email = field(data,"id"), email_address(data)
        if not email:
            raise Invalid("Informe um e-mail válido.")
        with self.lock, self.store.connect() as db:
            recipient = db.execute("SELECT email FROM recipients WHERE id=?", (ident,)).fetchone()
            if not recipient:
                raise Invalid("Destinatário não encontrado.")
            if recipient["email"] and recipient["email"] != email:
                raise Invalid("Este destinatário já tem outro e-mail. Atualize a página e confira o cadastro.")
            if not recipient["email"]:
                db.execute("UPDATE recipients SET email=? WHERE id=?", (email,ident))
                self.store.log(db, "E-mail do destinatário adicionado", ident)
        return {"id": ident, "email": email}

    def playlist(self, data):
        existing_id = field(data, "id", 36, True)
        title = field(data, "title")
        items = choices(data, "items", optional=bool(existing_id) and "items" in data)
        ident = existing_id or uid()
        with self.lock, self.store.connect() as db:
            previous_items = set()
            if existing_id:
                updated = db.execute("UPDATE playlists SET title=? WHERE id=?", (title, ident))
                if not updated.rowcount:
                    raise Invalid("Playlist não encontrada.")
                previous_items = {row["demo_id"] for row in db.execute(
                    "SELECT demo_id FROM playlist_items WHERE playlist_id=?", (ident,))}
            else:
                db.execute("INSERT INTO playlists(id,title) VALUES(?,?)", (ident, title))
            for track_id in set(items) - previous_items:
                if not db.execute("SELECT id FROM demos WHERE id=? AND archived=0", (track_id,)).fetchone():
                    raise Invalid("Adicione apenas faixas ativas.")
            if existing_id:
                db.execute("DELETE FROM playlist_items WHERE playlist_id=?", (ident,))
            db.executemany("INSERT INTO playlist_items VALUES(?,?,?)",
                           ((ident, track_id, position) for position, track_id in enumerate(items)))
            self.store.log(db, "Playlist salva", ident)
        return {"id": ident}

    def share(self, data):
        recipient_id = field(data,"recipient")
        mode = field(data,"mode")
        if mode not in {"link","code","email","google"}:
            raise Invalid("A modalidade precisa de um destinatário compatível.")
        share_id = field(data, "id", 36, True) or uid()
        if not re.fullmatch("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}", share_id):
            raise Invalid("Identificador do convite inválido.")
        expires = field(data,"expiresAt",40,True) or None
        if expires:
            try:
                end = dt.datetime.fromisoformat(expires.replace("Z","+00:00"))
                if not end.tzinfo or end <= dt.datetime.now(dt.timezone.utc):
                    raise ValueError
                expires = end.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
            except ValueError:
                raise Invalid("Informe uma expiração futura com fuso horário.") from None
        limit = count(data,"maxPlays",1,10000,True)
        sessions = count(data,"maxSessions",1,10)
        minutes = count(data,"sessionMinutes",1,1440)
        seek = data.get("allowSeek", True)
        if not isinstance(seek,bool):
            raise Invalid("Opção de busca inválida.")
        versions = choices(data, "versions", True)
        artwork_playlist = field(data,"artworkPlaylist",36,True)
        for playlist in choices(data, "playlists", True):
            self.store.one("SELECT id FROM playlists WHERE id=?", (playlist,))
            versions.extend(row["id"] for row in self.store.rows("""SELECT
                COALESCE(primary_version.version_id,
                    (SELECT v.id FROM versions v WHERE v.demo_id=d.id ORDER BY created DESC,rowid DESC LIMIT 1)) AS id
                FROM playlist_items p JOIN demos d ON d.id=p.demo_id
                LEFT JOIN demo_primary_versions primary_version ON primary_version.demo_id=d.id
                WHERE p.playlist_id=? AND d.archived=0 ORDER BY position""",(playlist,)))
        versions = list(dict.fromkeys(versions))
        if not 1 <= len(versions) <= 20:
            raise Invalid("Escolha de 1 a 20 versões por compartilhamento.")
        spec = (recipient_id, mode, expires, limit, sessions, minutes, int(seek))
        with self.lock, self.store.connect() as db:
            existing = db.execute("""SELECT recipient_id,mode,expires_at,max_plays,
                max_sessions,session_minutes,allow_seek,status FROM shares WHERE id=?""", (share_id,)).fetchone()
            if existing:
                saved_versions = [row["version_id"] for row in db.execute(
                    "SELECT version_id FROM share_tracks WHERE share_id=? ORDER BY position", (share_id,))]
                if tuple(existing) != (*spec, existing["status"]) or saved_versions != versions:
                    raise Invalid("Este rascunho foi salvo com outras definições. Abra-o em Convites.")
                if existing["status"] == "revoked":
                    raise Invalid("Este convite já foi revogado.")
                return {"id": share_id}
            recipient = db.execute("SELECT name,email FROM recipients WHERE id=?", (recipient_id,)).fetchone()
            if not recipient:
                raise Invalid("Destinatário não encontrado.")
            email = recipient["email"] if mode in {"email", "google"} else ""
            if mode in {"email", "google"} and not email:
                raise Invalid("Esta modalidade exige um destinatário com e-mail.")
            db.execute("""INSERT INTO shares(id,recipient_id,mode,expires_at,max_plays,max_sessions,
                session_minutes,allow_seek,recipient,email,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (share_id,*spec,recipient["name"],email,now()))
            for pos, version in enumerate(versions):
                if not db.execute("""SELECT v.id FROM versions v JOIN demos d ON d.id=v.demo_id
                                    WHERE v.id=? AND d.archived=0""",(version,)).fetchone():
                    raise Invalid("Uma das versões selecionadas está indisponível.")
                db.execute("INSERT INTO share_tracks(share_id,version_id,position) VALUES(?,?,?)",(share_id,version,pos))
            db.execute("""INSERT INTO invite_artwork
                SELECT t.share_id,t.version_id,'cover.webp',a.image FROM share_tracks t
                JOIN versions v ON v.id=t.version_id JOIN track_artwork a ON a.id=v.demo_id
                WHERE t.share_id=?""",(share_id,))
            if artwork_playlist:
                db.execute("""INSERT INTO invite_artwork SELECT ?,?,'playlist.webp',image
                    FROM playlist_artwork WHERE id=? AND NOT EXISTS (
                        SELECT 1 FROM share_tracks t JOIN versions v ON v.id=t.version_id
                        WHERE t.share_id=? AND NOT EXISTS (
                            SELECT 1 FROM playlist_items p WHERE p.playlist_id=? AND p.demo_id=v.demo_id
                        ))""",(share_id,versions[0],artwork_playlist,share_id,artwork_playlist))
            self.store.log(db, "Rascunho criado", share_id)
        return {"id": share_id}

    def settings(self, data):
        brand, retention = field(data,"brand",80), count(data,"retention",1,365)
        with self.lock, self.store.connect() as db:
            db.executemany("UPDATE settings SET value=? WHERE key=?", [(brand,"brand"),(str(retention),"retention")])
            self.store.prune_history(db)
            self.store.log(db, "Configurações atualizadas")
        return {}

    def _share(self, ident):
        return self.store.one("SELECT * FROM shares WHERE id=?", (ident,))

    def publish(self, data):
        ident = field(data,"id")
        code = data.get("code", "")
        with self.lock:
            share = self._share(ident)
            if share["status"] == "active":
                return self.link(data, manual_code=code)
            if share["status"] != "draft":
                raise Invalid("O compartilhamento foi revogado.")
            if share["mode"] == "code":
                if not isinstance(code, str) or (code and not (6 <= len(code) <= 64 and code == code.strip())):
                    raise Invalid("Use de 6 a 64 caracteres, sem espaços nas extremidades, ou deixe o código fixo em branco.")
                saved = self.store.rows("SELECT manual_fingerprint FROM share_fixed_codes WHERE share_id=?", (ident,))
                if saved:
                    fingerprint = saved[0]["manual_fingerprint"]
                    if fingerprint is None and code:
                        raise Invalid("Este convite usa um código fixo gerado. Deixe o campo em branco para continuar.")
                    if fingerprint is not None and not hmac.compare_digest(fingerprint, self.store.manual_code_fingerprint(ident, code)):
                        raise Invalid("Digite o código fixo informado na primeira tentativa de publicação.")
            tracks = self.store.rows("""SELECT v.*,d.title,d.description FROM versions v JOIN demos d ON d.id=v.demo_id
                        JOIN share_tracks t ON t.version_id=v.id WHERE t.share_id=? ORDER BY t.position""",(ident,))
            if self.publishing:
                raise Invalid("Já há um compartilhamento sendo publicado. Aguarde.")
            self.publishing = ident
        try:
            return self.publish_package(share, tracks, code)
        finally:
            with self.lock:
                self.publishing = None

    def check_not_publishing(self, ident):
        if self.publishing == ident:
            raise Invalid("Aguarde a publicação deste compartilhamento terminar.")

    def publish_package(self, share, tracks, code):
        ident = share["id"]
        root = self.store.home / "packages" / ident
        root.mkdir(parents=True,exist_ok=True,mode=0o700)
        key_dir = self.store.home / "keys"
        with self.lock:
            self.media.initialize_keys(key_dir)
        metadata = []
        files = []
        for track in tracks:
            dest = root / track["id"]
            receipt = root / (track["id"] + ".json")
            if receipt.exists() and dest.is_dir():
                media = json.loads(receipt.read_text(encoding="utf8"))
            else:
                if dest.exists():
                    shutil.rmtree(dest)
                audio = self.store.home / "originals" / (track["id"] + track["suffix"])
                with audio.open("rb") as original:
                    if hashlib.file_digest(original, "sha256").hexdigest() != track["sha256"]:
                        raise Invalid("O original diverge do SHA-256 da importação. Restaure uma cópia íntegra.")
                media = self.media.render(audio,dest,key_dir,track["id"],ident)
                temporary = receipt.with_suffix(".tmp")
                temporary.write_text(json.dumps(media), encoding="utf8")
                temporary.replace(receipt)
            segments = media["segments"]
            if (media["manifest"] != "index.m3u8" or not segments or
                    segments != [f"seg{i:05d}.ts" for i in range(len(segments))] or
                    not re.fullmatch("[0-9a-f]{32}",media["payload"])):
                raise Invalid("O pacote de áudio não corresponde ao formato de distribuição.")
            metadata.append(dict(id=track["id"],title=track["title"],description=track["description"],
                version=track["label"],duration=media["duration"],peaks=json.loads(track["peaks"]),
                watermark=media["payload"],segments=len(segments)))
            names = [*segments, media["manifest"]]
            hashes = media.get("hashes", {})
            if set(hashes) != set(names):
                raise Invalid("O pacote local precisa de comprovantes de integridade. Revogue este rascunho e crie outro.")
            files.extend((track["id"], dest / name, hashes[name]) for name in names)
        with self.store.connect() as db:
            db.executemany("UPDATE share_tracks SET watermark=? WHERE version_id=? AND share_id=?",
                           [(t["watermark"],t["id"],ident) for t in metadata])
            for cover in db.execute("SELECT track_id,name,image FROM invite_artwork WHERE share_id=?",(ident,)):
                path = root / cover["track_id"] / cover["name"]
                path.write_bytes(cover["image"])
                files.append((cover["track_id"],path,hashlib.sha256(cover["image"]).hexdigest()))
        request = dict(id=ident,token=self.store.token(ident),inviteCode=self.store.invite_code(ident),
            recipient=share["recipient"],mode=share["mode"],
            expiresAt=share["expires_at"],maxPlays=share["max_plays"],maxSessions=share["max_sessions"],
            sessionMinutes=share["session_minutes"],allowSeek=bool(share["allow_seek"]),tracks=metadata)
        if share["mode"] in {"email", "google"}:
            request["email"] = share["email"]
        if share["mode"] == "code":
            request["code"] = code or self.store.fixed_code(ident)
        with (self.cloud.pipeline() if isinstance(self.cloud, Cloud) else nullcontext(self.cloud.call)) as call:
            alias = self.upload_package(call, ident, request, files, automatically_generated=not code)
        with self.store.connect() as db:
            db.execute("UPDATE shares SET status='active' WHERE id=?", (ident,))
            db.execute("INSERT OR REPLACE INTO share_public_aliases VALUES(?,?)", (ident, alias))
            self.store.log(db, "Compartilhamento publicado", ident)
        shutil.rmtree(root, ignore_errors=True)
        return self.invite_credentials(alias, request["token"], request["inviteCode"], request.get("code"))

    def upload_package(self, call, ident, request, files, automatically_generated=False):
        alias = public_alias(call("POST","shares",request))
        if request.get("mode") == "code":
            fingerprint = None if automatically_generated else self.store.manual_code_fingerprint(ident, request["code"])
            with self.store.connect() as db:
                db.execute("INSERT OR IGNORE INTO share_fixed_codes VALUES(?,?)", (ident, fingerprint))
        for start in range(0,len(files),200):
            batch = files[start:start+200]
            try:
                inventory = call("POST",f"shares/{ident}/ready",
                    {"objects": [(track,path.name,sha) for track,path,sha in batch]}).get("ready")
            except Offline as error:
                if error.status != 404:
                    raise
                inventory = []
            if not isinstance(inventory,list) or any(type(index) is not int or not 0 <= index < len(batch) for index in inventory):
                raise Offline("A distribuição retornou um inventário de áudio inválido.")
            ready = set(inventory)
            for index,(track_id,path,expected_hash) in enumerate(batch):
                if index in ready:
                    continue
                with path.open("rb") as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != expected_hash:
                        raise Invalid("O pacote mudou após a validação da marca. Revogue este rascunho e crie outro.")
                    stream.seek(0)
                    call("PUT",f"shares/{ident}/tracks/{track_id}/objects/{path.name}",file=stream)
        call("POST",f"shares/{ident}/publish",{})
        return alias

    def link(self, data, *, manual_code=None):
        share = self._share(field(data,"id"))
        if share["status"] != "active":
            raise Invalid("O link está disponível após a publicação.")
        ident = share["id"]
        token, code = self.store.token(ident), self.store.invite_code(ident)
        fixed_code = None
        if share["mode"] == "code":
            saved = self.store.rows("SELECT manual_fingerprint FROM share_fixed_codes WHERE share_id=?", (ident,))
            if saved:
                fingerprint = saved[0]["manual_fingerprint"]
                if fingerprint is None:
                    fixed_code = self.store.fixed_code(ident)
                elif isinstance(manual_code, str) and hmac.compare_digest(fingerprint, self.store.manual_code_fingerprint(ident, manual_code)):
                    fixed_code = manual_code
        try:
            result = self.cloud.call("POST", f"shares/{ident}/invite-code", {"token": token, "inviteCode": code})
            alias = public_alias(result)
        except Offline:
            saved = self.store.rows("SELECT alias FROM share_public_aliases WHERE share_id=?", (ident,))
            if not saved:
                raise
            return self.invite_credentials(saved[0]["alias"], token, None, fixed_code)
        with self.store.connect() as db:
            db.execute("INSERT OR REPLACE INTO share_public_aliases VALUES(?,?)", (ident, alias))
        return self.invite_credentials(alias, token, code if result.get("registered") is True else None, fixed_code)

    def invite_credentials(self, alias, token, code, fixed_code=None):
        result = {"url": self.cloud.listener + "/listen/" + alias + "#" + token, "inviteCode": code}
        if fixed_code is not None:
            result["fixedCode"] = fixed_code
        return result

    def revoke(self, data):
        with self.lock, self.store.connect() as db:
            share = self._share(field(data,"id"))
            self.check_not_publishing(share["id"])
            if share["status"] == "deleting":
                raise Invalid("A exclusão deste convite está pendente. Use Excluir para continuar.")
            if share["status"] == "revoked":
                return {}
            try:
                confirmation = self.cloud.call("POST","shares/" + share["id"] + "/revoke",{})
                if confirmation.get("revoked") is not True:
                    raise Offline("A distribuição não confirmou a revogação.")
            except Offline as exc:
                if share["status"] != "draft" or exc.status != 404:
                    raise
            db.execute("UPDATE shares SET status='revoked' WHERE id=?", (share["id"],))
            self.store.log(db, "Compartilhamento revogado", share["id"])
            shutil.rmtree(self.store.home / "packages" / share["id"],ignore_errors=True)
        return {}

    def events(self, data):
        share = self._share(field(data,"id"))
        before = count(data, "before", 1, 99999999, True)
        query = "?before=" + str(before) if before else ""
        return self.cloud.call("GET","shares/" + share["id"] + "/events" + query)

    def marked_copies(self, before=None):
        if before:
            cursor = self.store.one("SELECT created,id FROM marked_copies WHERE id=?", (before,))
            condition, args = "WHERE (created,id)<(?,?)", (cursor["created"], cursor["id"])
        else:
            condition, args = "", ()
        rows = self.store.rows(f"""SELECT id,title,label,destination,created FROM marked_copies
            {condition} ORDER BY created DESC,id DESC LIMIT 26""", args)
        return {"items": rows[:25], "next": rows[24]["id"] if len(rows) > 25 else None}

    def copy_path(self, ident):
        if not COPY_ID.fullmatch(ident):
            raise Invalid("Cópia inválida.")
        return self.store.home / "marked-copies" / (ident + ".wav")

    def export_copy(self, data):
        ident = field(data, "id", 36)
        version = field(data, "version", 36)
        destination = field(data, "destination")
        final = self.copy_path(ident)
        if not self.export_lock.acquire(blocking=False):
            raise Invalid("Há uma cópia em processamento. Aguarde e tente novamente.")
        try:
            previous = self.store.rows("SELECT version_id,destination FROM marked_copies WHERE id=?", (ident,))
            if previous:
                if (previous[0]["version_id"], previous[0]["destination"]) != (version, destination):
                    raise Invalid("Esta solicitação já foi usada para outra cópia.")
                return {"id": ident}
            key_dir = self.store.home / "keys"
            with tempfile.TemporaryDirectory(dir=final.parent, prefix=".render-") as scratch:
                folder = Path(scratch)
                with self.lock:
                    track = self.store.one("""SELECT v.id,v.label,v.suffix,v.sha256,d.title
                        FROM versions v JOIN demos d ON d.id=v.demo_id WHERE v.id=?""", (version,))
                    source = folder / ("source" + track["suffix"])
                    os.link(self.store.home / "originals" / (track["id"] + track["suffix"]), source)
                    self.media.initialize_keys(key_dir)
                with source.open("rb") as original:
                    if hashlib.file_digest(original, "sha256").hexdigest() != track["sha256"]:
                        raise Invalid("O original diverge do SHA-256 da importação. Restaure uma cópia íntegra.")
                ready = folder / "marked.wav"
                watermark = self.media.export_marked(source, ready, key_dir, version, ident)
                with ready.open("rb") as stream:
                    digest = hashlib.file_digest(stream, "sha256").hexdigest()
                with self.lock:
                    try:
                        with self.store.connect() as db:
                            db.execute("""INSERT INTO marked_copies(id,version_id,title,label,destination,created,watermark,sha256)
                                VALUES(?,?,?,?,?,?,?,?)""",
                                (ident,version,track["title"],track["label"],destination,now(),watermark,digest))
                            ready.replace(final)
                    except BaseException:
                        final.unlink(missing_ok=True)
                        raise
            return {"id": ident}
        finally:
            self.export_lock.release()

    def investigate(self, source, speed):
        report = self.media.detect(source,self.store.home / "keys",speed=speed)
        candidates = list(dict.fromkeys(report["candidates"]))
        matches = self.store.rows("""SELECT s.id AS share_id,s.recipient,s.mode,s.created,v.label,
                d.title,t.watermark FROM share_tracks t JOIN shares s ON s.id=t.share_id
                JOIN versions v ON v.id=t.version_id JOIN demos d ON d.id=v.demo_id
                JOIN json_each(?) candidate ON t.watermark=candidate.value ORDER BY candidate.key""",
                (json.dumps(candidates),)) if candidates else []
        copies = self.store.rows("""SELECT m.title,m.label,m.destination,m.created
            FROM marked_copies m JOIN json_each(?) candidate ON m.watermark=candidate.value
            ORDER BY candidate.key""", (json.dumps(candidates),)) if candidates else []
        status = "match" if len(matches) + len(copies) == 1 and report["status"] == "candidates" else (
            "no_mark" if not candidates and report["status"] == "no_mark" else "inconclusive")
        for match in matches:
            try:
                match["events"] = self.events({"id":match["share_id"]}).get("events",[])
            except (Offline,OSError):
                match["events"] = None
        with self.store.connect() as db:
            self.store.log(db, "Análise forense", report["sha256"])
        return {"status":status,"sha256":report["sha256"],"raw":report["raw"],"matches":matches + copies,"candidates":candidates}
