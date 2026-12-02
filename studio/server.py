import base64
from collections import deque
import hashlib
import hmac
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
from pathlib import Path
import secrets
import sqlite3
import tempfile
import threading
import time
from urllib.parse import urlsplit

from .backup import backup
from .cloud import Offline
from .service import AUDIO_TYPES
from .store import Invalid, PACKAGE, uid


class RequestError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


class LocalServer(ThreadingHTTPServer):
    daemon_threads = False
    allow_reuse_address = True

    def __init__(self, address, studio):
        super().__init__(address, Handler)
        self.studio = studio
        self.sessions = {}
        self.failures = deque()
        self.guard = threading.Lock()
        self.uploads = threading.BoundedSemaphore(2)
        self.preview_lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    server_version = "OpenWaves"
    sys_version = ""

    def log_message(self, format, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(60)

    def reply(self,status,payload,media="application/json; charset=utf-8",cookie=None,style_nonce=None):
        body = json.dumps(payload,ensure_ascii=False).encode() if isinstance(payload,dict) else payload
        self.send_response(status)
        self.send_header("Content-Type",media)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Robots-Tag","noindex, nofollow")
        self.send_header("Referrer-Policy","no-referrer")
        styles = "style-src 'self'" + (f" 'nonce-{style_nonce}'" if style_nonce else "")
        self.send_header("Content-Security-Policy",f"default-src 'self'; script-src 'self'; {styles}; connect-src 'self'; img-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        if cookie:
            self.send_header("Set-Cookie",cookie)
        self.end_headers()
        self.wfile.write(body)

    def check_host(self,write=False):
        host = self.headers.get("Host","").lower()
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
            return b""
        token = cookies.get("__Host-owstudio")
        return hashlib.sha256(token.value.encode()).digest() if token else b""

    def session(self,write=False):
        key = self.key()
        with self.server.guard:
            session = self.server.sessions.get(key)
            if not session or session[0] <= time.monotonic():
                self.server.sessions.pop(key,None)
                raise RequestError(401,"Entre no estúdio para continuar.")
            if write and not hmac.compare_digest(self.headers.get("X-Studio-CSRF","").encode(),session[1].encode()):
                raise RequestError(403,"Atualize a página para renovar a proteção da sessão.")
            return session[1]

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
                raise RequestError(401,"Credencial inválida.")
            failures.clear()
            self.server.sessions = {k:v for k,v in self.server.sessions.items() if v[0] > t}
            if len(self.server.sessions)>=32:
                del self.server.sessions[next(iter(self.server.sessions))]
            token, csrf = secrets.token_urlsafe(32),secrets.token_urlsafe(24)
            self.server.sessions[hashlib.sha256(token.encode()).digest()] = (t+8*3600,csrf)
        self.reply(200,{"csrf":csrf},cookie="__Host-owstudio=" + token + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800")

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
            with tempfile.NamedTemporaryFile(dir=studio.store.home/"temp",suffix=suffix,delete=False) as tmp:
                source = Path(tmp.name)
                try:
                    remaining=size
                    while remaining:
                        part = self.rfile.read(min(1024*1024,remaining))
                        if not part:
                            raise Invalid("O envio do arquivo foi interrompido.")
                        tmp.write(part)
                        remaining -= len(part)
                except BaseException:
                    tmp.close()
                    source.unlink(missing_ok=True)
                    raise
            try:
                if path == "/api/import":
                    return studio.import_audio(source,metadata)
                return studio.investigate(source,metadata.get("speed") is True)
            finally:
                source.unlink(missing_ok=True)
        finally:
            self.server.uploads.release()

    def run(self,write):
        self.check_host(write)
        studio = self.server.studio
        path = urlsplit(self.path).path
        if not write:
            if path == "/room.webp":
                self.reply(200,(PACKAGE.parent/"public"/"room.webp").read_bytes(),"image/webp")
                return
            assets = {"/":("index.html","text/html; charset=utf-8"),
                      "/app.js":("app.js","application/javascript"),
                      "/player.js":("player.js","application/javascript"),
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
                self.reply(200,content,mime,style_nonce=nonce)
                return
            csrf = self.session()
            waveform = re.fullmatch(r"/api/waveform/([a-f0-9-]{36})", path)
            if waveform:
                track = studio.store.one("SELECT duration,peaks FROM versions WHERE id=?", (waveform[1],))
                self.reply(200,{"duration":track["duration"],"peaks":json.loads(track["peaks"])})
                return
            preview = re.fullmatch(r"/api/preview/([a-f0-9-]{36})", path)
            if preview:
                self.preview(preview[1])
                return
            if path == "/api/state":
                self.reply(200,dict(studio.state(),csrf=csrf))
                return
            if path == "/api/usage":
                self.reply(200,studio.cloud.call("GET","usage"))
                return
            raise RequestError(404,"Página desconhecida.")
        if path == "/api/login":
            self.login()
            return
        self.session(True)
        if path == "/api/logout":
            with self.server.guard:
                self.server.sessions.pop(self.key(),None)
            self.reply(200,{},cookie="__Host-owstudio=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0")
            return
        if path in ("/api/import","/api/investigate"):
            result = self.upload(path)
        elif path == "/api/backup":
            self.data()
            with studio.lock:
                dest = backup(studio.store,studio.store.home/"backups"/("openwaves-"+uid()+".zip"))
                result = {"file":str(dest)}
        else:
            actions = {"demo":studio.demo_action,"recipient":studio.recipient,"playlist":studio.playlist,
                       "share":studio.share,"publish":studio.publish,"link":studio.link,"revoke":studio.revoke,
                       "settings":studio.settings,"events":studio.events}
            action = actions.get(path.removeprefix("/api/")) if path.startswith("/api/") else None
            if not action:
                raise RequestError(404,"Operação desconhecida.")
            result = action(self.data())
        self.reply(200,result)

    def preview(self, version):
        studio = self.server.studio
        from audio.pipeline import FFMPEG, INPUT_OPTIONS, MAX_SECONDS, run
        with self.server.preview_lock:
            info = studio.store.one("SELECT suffix FROM versions WHERE id=?", (version,))
            folder = studio.store.home / "previews"
            folder.mkdir(mode=0o700, exist_ok=True)
            target = folder / (version + ".mp3")
            if not target.exists():
                original = studio.store.home / "originals" / (version + info["suffix"])
                with tempfile.TemporaryDirectory(dir=folder) as temp:
                    ready = Path(temp) / "preview.mp3"
                    run([*FFMPEG, *INPUT_OPTIONS, "-i", str(original), "-map", "0:a:0",
                         "-map_metadata", "-1", "-t", str(MAX_SECONDS), "-c:a", "libmp3lame",
                         "-b:a", "192k", str(ready)])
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
