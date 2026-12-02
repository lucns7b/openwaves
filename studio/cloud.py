from contextlib import contextmanager
import http.client
import json
import os
from pathlib import Path
import urllib.parse

from .store import Invalid


class Offline(RuntimeError):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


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
        self.url = urllib.parse.urlsplit(self.base)

    @contextmanager
    def pipeline(self):
        token_file = os.environ.get("OPENWAVES_ADMIN_TOKEN_FILE")
        token = Path(token_file).read_text().strip() if token_file else os.environ.get("ADMIN_TOKEN")
        if not token:
            raise Offline("Configure a credencial administrativa para conectar a distribuição.")
        connection_type = http.client.HTTPSConnection if self.url.scheme == "https" else http.client.HTTPConnection
        connection = connection_type(self.url.hostname, self.url.port, timeout=40)
        connection.blocksize = 64*1024
        try:
            yield lambda method, path, payload=None, file=None: self._call(connection, token, method, path, payload, file)
        finally:
            connection.close()

    def call(self, method, path, payload=None, file=None):
        with self.pipeline() as call:
            return call(method, path, payload, file)

    def _call(self, connection, token, method, path, payload, file):
        headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
        if file is None:
            body = json.dumps(payload).encode() if payload is not None else None
            headers["Content-Type"] = "application/json"
        else:
            body = file
            headers["Content-Type"] = "application/octet-stream"
            headers["Content-Length"] = str(os.fstat(file.fileno()).st_size)
        try:
            connection.request(method, "/api/admin/" + path, body, headers)
            with connection.getresponse() as response:
                data = response.read(2_000_001)
                if len(data) > 2_000_000:
                    connection.close()
                    raise Offline("A distribuição retornou uma resposta muito grande.")
                if not 200 <= response.status < 300:
                    try:
                        detail = json.loads(data).get("error", "")
                        if not isinstance(detail, str) or not detail.replace("_", "").isalnum() or len(detail) > 64:
                            detail = ""
                    except (ValueError, AttributeError):
                        detail = ""
                    raise Offline(f"A distribuição recusou a operação (HTTP {response.status} {detail}).", response.status)
                return json.loads(data) if data else {}
        except (OSError, ValueError, http.client.HTTPException):
            connection.close()
            raise Offline("A distribuição não respondeu. Confira a URL e a conexão.") from None
