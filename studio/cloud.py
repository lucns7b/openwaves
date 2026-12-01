import json
import os
from pathlib import Path
import urllib.error
import urllib.parse
import urllib.request

from .store import Invalid


class Offline(RuntimeError):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def origin(value):
    url = urllib.parse.urlsplit(value)
    if (url.scheme not in ("http", "https") or not url.hostname or url.username or url.password
            or url.query or url.fragment or url.path not in ("", "/")):
        raise Invalid("A URL do serviço deve conter somente uma origem HTTP ou HTTPS.")
    if url.scheme == "http" and url.hostname not in ("localhost", "127.0.0.1", "::1", "worker", "host.docker.internal"):
        raise Invalid("Configure HTTPS para o serviço remoto.")
    return value.rstrip("/")


class Cloud:
    def __init__(self):
        self.base = origin(os.environ.get("OPENWAVES_CLOUD_URL", "http://127.0.0.1:8787"))
        self.listener = origin(os.environ.get("OPENWAVES_LISTENER_URL", self.base))
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def call(self, method, path, payload=None, file=None):
        token_file = os.environ.get("OPENWAVES_ADMIN_TOKEN_FILE")
        token = Path(token_file).read_text().strip() if token_file else os.environ.get("ADMIN_TOKEN")
        if not token:
            raise Offline("Configure a credencial administrativa para conectar a distribuição.")
        headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
        if file is None:
            body = json.dumps(payload).encode() if payload is not None else None
            headers["Content-Type"] = "application/json"
        else:
            body = file
            headers["Content-Type"] = "application/octet-stream"
            headers["Content-Length"] = str(os.fstat(file.fileno()).st_size)
        request = urllib.request.Request(self.base + "/api/admin/" + path, data=body, method=method, headers=headers)
        try:
            with self.opener.open(request, timeout=40) as response:
                data = response.read(2_000_001)
                if len(data) > 2_000_000:
                    raise Offline("A distribuição retornou uma resposta muito grande.")
                return json.loads(data) if data else {}
        except urllib.error.HTTPError as error:
            try:
                detail = json.load(error).get("error", "")
                if not isinstance(detail, str) or not detail.replace("_", "").isalnum() or len(detail) > 64:
                    detail = ""
            except (ValueError, AttributeError):
                detail = ""
            raise Offline(f"A distribuição recusou a operação (HTTP {error.code} {detail}).", error.code) from None
        except (OSError, ValueError):
            raise Offline("A distribuição não respondeu. Confira a URL e a conexão.") from None
