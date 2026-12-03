import base64
from collections import deque
import hashlib
import hmac
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import secrets
import shutil
import sqlite3
import tempfile
import threading
import time
from urllib.parse import quote, urlsplit

from .backup import backup
from .artwork import MAX_UPLOAD
from .cloud import Offline
from .service import AUDIO_TYPES, field
from .store import Invalid, PACKAGE, uid

COOKIE_NAME = "__Host-owstudio"
COOKIE_FLAGS = "; Path=/; HttpOnly; Secure; SameSite=Strict"
REMEMBER_SECONDS = 30 * 24 * 3600
SESSION_SECONDS = 8 * 3600

class RequestError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


class LocalServer(ThreadingHTTPServer):
    daemon_threads = False
    allow_reuse_address = True

    def __init__(self, address, studio):
        super().__init__(address, Handler)
        self.studio = studio
        self.access_origin = os.environ.get("OPENWAVES_STUDIO_ORIGIN", "")
        self.access_host = urlsplit(self.access_origin).netloc
        self.access_proof = ""
        proof_file = os.environ.get("OPENWAVES_STUDIO_PROOF_FILE")
        if self.access_host and proof_file:
            try:
                proof = Path(proof_file).read_text(encoding="ascii").strip()
                if re.fullmatch(r"[a-f0-9]{64}", proof):
                    self.access_proof = proof
            except (OSError, UnicodeError):
                pass
        self.sessions_database = studio.store.home / "sessions.sqlite3"
        with studio.store.connect(self.sessions_database) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS sessions (
                token BLOB PRIMARY KEY, expires INTEGER NOT NULL, csrf TEXT NOT NULL
            )""")
            db.execute("""CREATE TABLE IF NOT EXISTS access_logins (
                session_hash BLOB PRIMARY KEY, expires INTEGER NOT NULL
            )""")
        self.failures = deque()
        self.guard = threading.Lock()
        self.uploads = threading.BoundedSemaphore(2)
        self.preview_lock = threading.Lock()
        self.copy_guard = threading.Lock()
        self.copy_job = None


class Handler(BaseHTTPRequestHandler):
    server_version = "OpenWaves"
    sys_version = ""

    def log_message(self, format, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(60)

    def reply(self,status,payload,media="application/json; charset=utf-8",cookie=None,style_nonce=None,etag=None):
        body = json.dumps(payload,ensure_ascii=False).encode() if isinstance(payload,dict) else payload
        self.send_response(status)
        self.send_header("Content-Type",media)
        if status != 304:
            self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","private, no-cache" if etag else "no-store")
        if etag:
            self.send_header("ETag",etag)
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Robots-Tag","noindex, nofollow")
        self.send_header("Referrer-Policy","no-referrer")
        styles = "style-src 'self'" + (f" 'nonce-{style_nonce}'" if style_nonce else "")
        self.send_header("Content-Security-Policy",f"default-src 'self'; script-src 'self'; {styles}; connect-src 'self'; img-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        if cookie:
            self.send_header("Set-Cookie",cookie)
        self.end_headers()
        self.wfile.write(body)

    def static_reply(self, content, media):
        etag = '"' + hashlib.sha256(content).hexdigest() + '"'
        validators = {
            value.strip().removeprefix("W/")
            for header in self.headers.get_all("If-None-Match", [])
            for value in header.split(",")
        }
        if etag in validators or "*" in validators:
            self.reply(304,b"",media,etag=etag)
        else:
            self.reply(200,content,media,etag=etag)

    def check_host(self,write=False):
        host = self.headers.get("Host","").lower()
        self.access_csrf = None
        if host and host == self.server.access_host:
            proof = self.headers.get("X-OpenWaves-Studio-Proof", "").encode()
            csrf = self.headers.get("X-OpenWaves-Studio-CSRF", "")
            if (not self.server.access_proof or not hmac.compare_digest(proof, self.server.access_proof.encode())
                    or not re.fullmatch(r"[a-f0-9]{64}", csrf)
                    or (write and self.headers.get("Origin") != self.server.access_origin)):
                raise RequestError(403,"Origem do estúdio inválida.")
            self.access_csrf = csrf
            return
        port = self.server.server_port
        allowed = {f"{h}:{port}" for h in ("localhost","127.0.0.1","[::1]")}
        if port == 80:
            allowed.update(("localhost","127.0.0.1","[::1]"))
        if host not in allowed or (write and self.headers.get("Origin") != "http://" + host):
            raise RequestError(403,"Origem local inválida.")

    def key(self):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie",""))
        except CookieError:
            return None
        token = cookies.get(COOKIE_NAME)
        return self.session_digest(token.value) if token and re.fullmatch(r"[A-Za-z0-9_-]{43}", token.value) else None

    def session_digest(self, token):
        return hmac.digest(self.server.studio.store.login, token.encode("ascii"), "sha256")

    def session_db(self):
        return self.server.studio.store.connect(self.server.sessions_database)

    def session(self,write=False):
        csrf = self.access_csrf
        if csrf is None:
            key = self.key()
            if key is not None:
                with self.session_db() as db:
                    session = db.execute("SELECT csrf FROM sessions WHERE token=? AND expires>?", (key, int(time.time()))).fetchone()
                    csrf = session["csrf"] if session else None
        if csrf is None:
            raise RequestError(401,"Entre no estúdio para continuar.")
        if write and not hmac.compare_digest(self.headers.get("X-Studio-CSRF","").encode(),csrf.encode()):
            raise RequestError(403,"Atualize a página para renovar a proteção da sessão.")
        return csrf

    def length(self,limit):
        lengths = self.headers.get_all("Content-Length",[])
        if self.headers.get("Transfer-Encoding") or len(lengths)!=1:
            raise RequestError(411,"Envie o tamanho do arquivo.")
        try:
            size = int(lengths[0])
        except ValueError:
            raise Invalid("Tamanho inválido.") from None
        if not 0 <= size <= limit:
            raise RequestError(413,"O arquivo excede o tamanho permitido.")
        return size

    def data(self):
        if self.headers.get_content_type() != "application/json":
            raise RequestError(415,"Envie JSON.")
        data = json.loads(self.rfile.read(self.length(32768)))
        if not isinstance(data,dict):
            raise Invalid("Dados inválidos.")
        return data

    def record_auth(self, action):
        store = self.server.studio.store
        try:
            with store.connect() as db:
                store.log(db, action)
        except sqlite3.Error:
            pass

    def record_google_login(self):
        session_hash = hashlib.sha256(self.access_csrf.encode()).digest()
        now = int(time.time())
        try:
            with self.session_db() as db:
                new_login = db.execute("""INSERT INTO access_logins(session_hash,expires) VALUES(?,?)
                    ON CONFLICT(session_hash) DO UPDATE SET expires=excluded.expires WHERE expires<=?""",
                    (session_hash, now + 2 * 86400, now)).rowcount
                if new_login:
                    db.execute("DELETE FROM access_logins WHERE expires<=?", (now,))
            if new_login:
                self.record_auth("Entrada no Studio com Google")
        except sqlite3.Error:
            pass

    def login(self):
        data = self.data()
        t = time.monotonic()
        with self.server.guard:
            failures = self.server.failures
            while failures and failures[0] <= t - 300:
                failures.popleft()
            if len(failures) >= 8:
                raise RequestError(429,"Aguarde cinco minutos antes de tentar novamente.")
            if not self.server.studio.store.valid_login(data.get("password")):
                failures.append(t)
                if len(failures) == 8:
                    self.record_auth("Tentativas de entrada local bloqueadas")
                raise RequestError(401,"Credencial inválida.")
            failures.clear()
        remember = data.get("remember", True) is True
        lifetime = REMEMBER_SECONDS if remember else SESSION_SECONDS
        token, csrf = secrets.token_urlsafe(32),secrets.token_urlsafe(24)
        now = int(time.time())
        with self.session_db() as db:
            db.execute("DELETE FROM sessions WHERE expires<=? OR token=?", (now, self.key()))
            db.execute("INSERT INTO sessions VALUES (?,?,?)", (self.session_digest(token), now + lifetime, csrf))
            db.execute("DELETE FROM sessions WHERE rowid IN (SELECT rowid FROM sessions ORDER BY rowid DESC LIMIT -1 OFFSET 32)")
        cookie = COOKIE_NAME + "=" + token + COOKIE_FLAGS
        if remember:
            cookie += "; Max-Age=" + str(lifetime)
        self.record_auth("Entrada local no Studio")
        self.reply(200,{"csrf":csrf},cookie=cookie)

    def upload(self, path):
        studio = self.server.studio
        if self.headers.get_content_type() != "application/octet-stream":
            raise RequestError(415,"Envie um arquivo de áudio.")
        size = self.length(512*1024**2)
        encoded = self.headers.get("X-Studio-Metadata","")
        if len(encoded)>18000:
            raise Invalid("Metadados muito grandes.")
        metadata = json.loads(base64.b64decode(encoded,validate=True))
        if not isinstance(metadata,dict):
            raise Invalid("Metadados inválidos.")
        suffix = metadata.get("suffix")
        if not isinstance(suffix,str) or suffix not in AUDIO_TYPES or not size:
            raise Invalid("Selecione um arquivo de áudio compatível.")
        if not self.server.uploads.acquire(blocking=False):
            raise RequestError(429,"Há dois arquivos em processamento. Aguarde.")
        try:
            checksum = hashlib.sha256() if path == "/api/import" else None
            with tempfile.NamedTemporaryFile(dir=studio.store.home/"temp",suffix=suffix,delete=False) as tmp:
                source = Path(tmp.name)
                try:
                    remaining=size
                    while remaining:
                        part = self.rfile.read(min(1024*1024,remaining))
                        if not part:
                            raise Invalid("O envio do arquivo foi interrompido.")
                        tmp.write(part)
                        if checksum is not None:
                            checksum.update(part)
                        remaining -= len(part)
                except BaseException:
                    tmp.close()
                    source.unlink(missing_ok=True)
                    raise
            try:
                if checksum is not None:
                    return studio.import_audio(source,metadata,checksum.hexdigest())
                return studio.investigate(source,metadata.get("speed") is True)
            finally:
                source.unlink(missing_ok=True)
        finally:
            self.server.uploads.release()

    def run(self,write):
        self.check_host(write)
        studio = self.server.studio
        path = urlsplit(self.path).path
        artwork = re.fullmatch(r"/api/artwork/(?:(login|room)|(track|playlist)/([a-f0-9-]{36}))", path)
        if not write:
            if path in {"/privacidade", "/cookies", "/termos"}:
                self.send_response(303)
                self.send_header("Location", studio.cloud.listener + path)
                self.send_header("Cache-Control", "no-store")
                self.send_header("Referrer-Policy", "no-referrer")
                self.end_headers()
                return
            if path == "/login-artwork":
                content = studio.get_artwork("login")
                if content is None:
                    self.static_reply((PACKAGE.parent/"public"/"sunse7-icon.svg").read_bytes(),"image/svg+xml")
                else:
                    self.static_reply(content,"image/webp")
                return
            if path == "/sunse7-icon.svg":
                self.static_reply((PACKAGE.parent/"public"/"sunse7-icon.svg").read_bytes(),"image/svg+xml")
                return
            assets = {"/":("index.html","text/html; charset=utf-8"),
                      "/app.js":("app.js","application/javascript"),
                      "/player.js":("player.js","application/javascript"),
                      "/player-shared.mjs":("player-shared.mjs","application/javascript"),
                      "/player-shared.css":("player-shared.css","text/css"),
                      "/vendor/wavesurfer.js":("vendor/wavesurfer-8.1.1.min.js","application/javascript"),
                      "/style.css":("style.css","text/css"),"/refinement.css":("refinement.css","text/css"),
                      "/share.css":("share.css","text/css"),"/design-system":("components.html","text/html; charset=utf-8")}
            for font in (
                "instrument-sans-latin-400-normal",
                "instrument-sans-latin-500-normal",
                "instrument-sans-latin-600-normal",
                "instrument-sans-latin-700-normal",
                "spline-sans-mono-latin-400-normal",
                "spline-sans-mono-latin-500-normal",
            ):
                assets[f"/fonts/{font}.woff2"] = (f"fonts/{font}.woff2","font/woff2")
            if path in assets:
                name, mime = assets[path]
                content = (PACKAGE/"static"/name).read_bytes()
                nonce = secrets.token_urlsafe(24) if path == "/" else None
                if nonce:
                    content = content.replace(b"__WAVE_STYLE_NONCE__",nonce.encode("ascii"))
                    if self.access_csrf:
                        content = content.replace(b'<html lang="pt-BR">', b'<html lang="pt-BR" data-auth="access">', 1)
                if mime.startswith("text/html"):
                    self.reply(200,content,mime,style_nonce=nonce)
                else:
                    self.static_reply(content,mime)
                return
            csrf = self.session()
            if artwork:
                content = studio.get_artwork(artwork[1] or artwork[2], artwork[3])
                if content is None:
                    raise RequestError(404,"Nenhuma capa cadastrada.")
                self.reply(200,content,"image/webp")
                return
            version = re.fullmatch(r"/api/versions/([a-f0-9-]{36})", path)
            if version:
                self.reply(200,studio.store.one("SELECT sha256 FROM versions WHERE id=?", (version[1],)))
                return
            waveform = re.fullmatch(r"/api/waveform/([a-f0-9-]{36})", path)
            if waveform:
                track = studio.store.one("SELECT duration,peaks FROM versions WHERE id=?", (waveform[1],))
                self.reply(200,{"duration":track["duration"],"peaks":json.loads(track["peaks"])})
                return
            preview = re.fullmatch(r"/api/preview/([a-f0-9-]{36})", path)
            if preview:
                self.preview(preview[1])
                return
            if path == "/api/marked-copies":
                self.reply(200,studio.marked_copies())
                return
            copies = re.fullmatch(r"/api/marked-copies/([a-f0-9-]{36})/(download|older|status)", path)
            if copies:
                if copies[2] == "older":
                    self.reply(200,studio.marked_copies(copies[1]))
                elif copies[2] == "status":
                    self.reply(200,self.marked_copy_status(copies[1]))
                else:
                    self.marked_copy_download(copies[1])
                return
            if path == "/api/state":
                if self.access_csrf:
                    self.record_google_login()
                requested = self.headers.get("X-Studio-Sections")
                sections = set(requested.split(",")) if requested else None
                self.reply(200,dict(studio.state(include_checksums=self.headers.get("X-Studio-Catalog") != "summary",
                                                sections=sections),csrf=csrf))
                return
            if path == "/api/usage":
                self.reply(200,studio.cloud.call("GET","usage"))
                return
            raise RequestError(404,"Página desconhecida.")
        if path == "/api/login":
            if self.access_csrf:
                raise RequestError(404,"Operação desconhecida.")
            self.login()
            return
        self.session(True)
        if path == "/api/logout":
            if self.access_csrf:
                self.record_auth("Saída do Studio com Google")
                self.reply(200,{"logout":"/cdn-cgi/access/logout"})
                return
            with self.session_db() as db:
                db.execute("DELETE FROM sessions WHERE token=?", (self.key(),))
            self.record_auth("Saída local do Studio")
            self.reply(200,{},cookie=COOKIE_NAME + "=" + COOKIE_FLAGS + "; Max-Age=0")
            return
        if artwork:
            kind, ident = artwork[1] or artwork[2], artwork[3]
            if self.headers.get_content_type() == "application/octet-stream":
                if not self.server.uploads.acquire(blocking=False):
                    raise RequestError(429,"Há arquivos em processamento. Aguarde.")
                try:
                    length = self.length(MAX_UPLOAD)
                    data = self.rfile.read(length)
                    if not length or len(data) != length:
                        raise Invalid("O envio da imagem foi interrompido.")
                    result = studio.set_artwork(kind,ident,data)
                finally:
                    self.server.uploads.release()
            elif self.data().get("remove") is True:
                result = studio.set_artwork(kind,ident,None)
            else:
                raise Invalid("Selecione uma imagem para enviar.")
        elif path in ("/api/import","/api/investigate"):
            result = self.upload(path)
        elif path == "/api/marked-copies":
            result = self.start_marked_copy(self.data())
        elif path == "/api/backup":
            self.data()
            with studio.lock:
                if studio.publishing:
                    raise Invalid("Aguarde a publicação terminar para criar o backup.")
                dest = backup(studio.store,studio.store.home/"backups"/("openwaves-"+uid()+".zip"))
                result = {"file":str(dest)}
        else:
            actions = {"demo":studio.demo_action,"track-edit":studio.edit_track,"primary-version":studio.set_primary_version,
                       "recipient":studio.recipient,"recipient-edit":studio.edit_recipient,"recipient-email":studio.add_recipient_email,"playlist":studio.playlist,
                       "share":studio.share,"publish":studio.publish,"link":studio.link,"revoke":studio.revoke,
                       "settings":studio.settings,"events":studio.events,"delete":studio.delete}
            action = actions.get(path.removeprefix("/api/")) if path.startswith("/api/") else None
            if not action:
                raise RequestError(404,"Operação desconhecida.")
            result = action(self.data())
        self.reply(200,result)

    def start_marked_copy(self, data):
        studio = self.server.studio
        ident = field(data, "id", 36)
        spec = (field(data, "version", 36), field(data, "destination"))
        studio.copy_path(ident)
        with self.server.copy_guard:
            rows = studio.store.rows("SELECT version_id,destination FROM marked_copies WHERE id=?", (ident,))
            if rows:
                if tuple(rows[0].values()) != spec:
                    raise Invalid("Esta solicitação já foi usada para outra cópia.")
                return {"id": ident, "status": "ready"}
            current = self.server.copy_job
            if current and current["status"] == "processing":
                if (current["id"],current["spec"]) == (ident,spec):
                    return {"id": ident, "status": "processing"}
                raise RequestError(429, "Há uma cópia em processamento. Aguarde e tente novamente.")
            job = {"id": ident, "spec": spec, "status": "processing"}
            self.server.copy_job = job

        def render():
            try:
                studio.export_copy({"id":ident, "version":spec[0], "destination":spec[1]})
            except (Invalid, RuntimeError) as error:
                outcome = {"status":"failed","error":str(error)[:900]}
            except Exception:
                outcome = {"status":"failed","error":"Não foi possível gerar a cópia. Confira o armazenamento e tente novamente."}
            else:
                outcome = {"status":"ready"}
            with self.server.copy_guard:
                job.update(outcome)

        threading.Thread(target=render, name="marked-copy", daemon=True).start()
        return {"id":ident,"status":"processing"}

    def marked_copy_status(self, ident):
        with self.server.copy_guard:
            job = self.server.copy_job
            if job and job["id"] == ident:
                return {key:job[key] for key in ("id","status","error") if key in job}
            if self.server.studio.store.rows("SELECT 1 FROM marked_copies WHERE id=?", (ident,)):
                return {"id":ident,"status":"ready"}
        raise RequestError(404, "A geração foi interrompida. Tente novamente.")

    def marked_copy_download(self, ident):
        studio = self.server.studio
        info = studio.store.one("SELECT title,destination FROM marked_copies WHERE id=?", (ident,))
        try:
            file = studio.copy_path(ident).open("rb")
        except FileNotFoundError:
            raise RequestError(404, "O arquivo desta cópia não está disponível no armazenamento.") from None
        with file:
            name = quote(f"{info['title']} - {info['destination']}.wav".replace("/", "-").replace("\\", "-"), safe="")
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Disposition", f"attachment; filename=copia-rastreavel.wav; filename*=UTF-8''{name}")
            self.send_header("Content-Length", str(os.fstat(file.fileno()).st_size))
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.end_headers()
            shutil.copyfileobj(file, self.wfile, 65536)

    def preview(self, version):
        studio = self.server.studio
        info = studio.store.one("SELECT suffix FROM versions WHERE id=?", (version,))
        folder = studio.store.home / "previews"
        target = folder / (version + ".mp3")
        try:
            stream = target.open("rb")
        except FileNotFoundError:
            with self.server.preview_lock:
                if not target.exists():
                    from audio.pipeline import FFMPEG, MAX_SECONDS, read_audio
                    folder.mkdir(mode=0o700, exist_ok=True)
                    original = studio.store.home / "originals" / (version + info["suffix"])
                    with tempfile.TemporaryDirectory(dir=folder) as temp:
                        ready = Path(temp) / "preview.mp3"
                        read_audio(FFMPEG, original, ["-map", "0:a:0", "-map_metadata", "-1", "-t",
                                   str(MAX_SECONDS), "-c:a", "libmp3lame", "-b:a", "192k", str(ready)])
                        with studio.lock:
                            studio.store.one("SELECT id FROM versions WHERE id=?", (version,))
                            ready.replace(target)
                stream = target.open("rb")
        with stream:
            size = stream.seek(0, 2)
            start, end = 0, size - 1
            requested = self.headers.get("Range")
            if requested:
                match = re.fullmatch(r"bytes=(\d{0,16})-(\d{0,16})", requested)
                if match and any(match.groups()):
                    if match[1]:
                        start = int(match[1])
                        end = min(end, int(match[2])) if match[2] else end
                    else:
                        start = max(0, size-int(match[2]))
                else:
                    start = size
                if start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.end_headers()
                    return
            self.send_response(206 if requested else 200)
            if requested:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            remaining = end-start+1
            self.send_header("Content-Length", str(remaining))
            self.end_headers()
            stream.seek(start)
            while remaining:
                chunk = stream.read(min(remaining, 65536))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def handle_request(self,write):
        try:
            self.run(write)
        except RequestError as error:
            self.reply(error.status,{"error":error.message})
        except Invalid as error:
            self.reply(400,{"error":str(error)})
        except sqlite3.IntegrityError:
            self.reply(409,{"error":"Registro duplicado ou vinculado. Confira a versão e os itens selecionados."})
        except (ValueError,TypeError,KeyError):
            self.reply(400,{"error":"Não foi possível validar os dados enviados."})
        except Offline as error:
            self.reply(502,{"error":str(error)})
        except RuntimeError as error:
            # Audio pipeline exposes bounded, user-facing diagnostic messages.
            self.reply(422,{"error":str(error)[:900]})
        except (BrokenPipeError,ConnectionResetError):
            return
        except Exception:
            self.reply(500,{"error":"Falha local. Confira os executáveis de áudio, o espaço livre e as permissões da pasta de dados."})

    def do_GET(self):
        self.handle_request(False)

    def do_POST(self):
        self.handle_request(True)
