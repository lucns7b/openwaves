import http.client
import hashlib
import json
from pathlib import Path
import tempfile
import threading
import unittest
from zipfile import ZipFile
from unittest.mock import Mock
from studio.cloud import Offline

from studio.backup import backup, restore
from studio.server import LocalServer
from studio.service import Studio
from studio.store import Invalid, Store


class StudioTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def test_backup_preserves_forensic_records_and_login(self):
        store = Store(self.root / "live")
        with store.connect() as db:
            db.execute("INSERT INTO recipients(id,name,email) VALUES(?,?,?)", ("guest", "Synthetic recipient", ""))
        (store.home / "keys" / "payload-hmac.key").write_bytes(b"test-only")
        archive = backup(store, self.root / "archive.zip")
        restore(archive, self.root / "restored")
        restored = Store(self.root / "restored")
        self.assertEqual(restored.login, store.login)
        self.assertEqual(restored.token("123"), store.token("123"))
        self.assertEqual(restored.one("SELECT name FROM recipients WHERE id=?", ("guest",))["name"], "Synthetic recipient")
        self.assertEqual((restored.home / "keys" / "payload-hmac.key").read_bytes(), b"test-only")
        with self.assertRaises(Invalid):
            restore(archive, restored.home)

    def test_restore_rejects_paths_outside_archive(self):
        archive = self.root / "bad.zip"
        with ZipFile(archive, "w") as out:
            out.writestr("../outside", b"test")
        with self.assertRaises(Invalid):
            restore(archive, self.root / "recovered")
        self.assertFalse((self.root / "outside").exists())

    def test_damaged_credentials_stop_startup(self):
        for relative in ("admin-login.txt", "keys/links.hex"):
            with self.subTest(relative=relative):
                store = Store(self.root / Path(relative).stem)
                (store.home / relative).write_bytes(b"")
                with self.assertRaises(Invalid):
                    Store(store.home)

    def test_active_share_revocation_needs_remote_confirmation(self):
        cloud = Mock()
        cloud.call.side_effect = Offline("Distribuição indisponível", 404)
        studio = Studio(self.root / "live", cloud=cloud)
        with studio.store.connect() as db:
            db.execute("INSERT INTO recipients(id,name,email) VALUES('r','Teste','')")
            db.execute("""INSERT INTO shares(id,recipient_id,recipient,email,mode,max_sessions,session_minutes,allow_seek,created,status)
                          VALUES('s','r','Teste','','link',1,60,1,'today','active')""")
        with self.assertRaises(Offline):
            studio.revoke({"id":"s"})
        self.assertEqual(studio._share("s")["status"], "active")

    def test_publish_checks_catalog_hash_before_render(self):
        media, cloud = Mock(), Mock()
        studio = Studio(self.root / "live", cloud=cloud, media=media)
        source = self.root / "synthetic.wav"
        source.write_bytes(b"original synthetic fixture")
        media.inspect_audio.return_value = {
            "sha256": hashlib.sha256(source.read_bytes()).hexdigest(), "duration": 1, "peaks": [0.5]
        }
        version = studio.import_audio(source, {"title":"Teste", "label":"v1"})["id"]
        recipient = studio.recipient({"name":"Teste"})["id"]
        share = studio.share({"versions":[version], "recipient":recipient, "mode":"link",
                              "sessionMinutes":60, "maxSessions":1})
        (studio.store.home / "originals" / (version+".wav")).write_bytes(b"changed")
        with self.assertRaisesRegex(Invalid, "SHA-256"):
            studio.publish(share)
        media.render.assert_not_called()
        cloud.call.assert_not_called()

    def test_share_reuses_requested_id_for_the_same_google_invite(self):
        media = Mock()
        studio = Studio(self.root / "live", media=media)
        source = self.root / "synthetic.wav"
        source.write_bytes(b"synthetic fixture")
        media.inspect_audio.return_value = {"sha256": "0"*64, "duration": 1, "peaks": [0.5]}
        version = studio.import_audio(source, {"title":"Teste", "label":"v1"})["id"]
        recipient = studio.recipient({"name":"Teste", "email":"guest@example.test"})["id"]
        share_id = "98d8f1c2-c4ab-42c3-87b9-b5bb45659d34"
        request = {"id":share_id, "versions":[version], "recipient":recipient, "mode":"google",
                   "sessionMinutes":60, "maxSessions":1}

        self.assertEqual(studio.share(request), {"id":share_id})
        self.assertEqual(studio.share(request), {"id":share_id})
        with self.assertRaisesRegex(Invalid, "outras definições"):
            studio.share({**request, "maxSessions":2})
        state = studio.state()
        self.assertEqual(len(state["shares"]), 1)
        self.assertEqual(state["shares"][0]["email"], "guest@example.test")
        self.assertEqual(state["shareTracks"], [{"share_id":share_id, "version_id":version, "position":0}])

    def test_restore_verifies_audio_contents(self):
        store = Store(self.root / "live")
        with store.connect() as db:
            db.execute("INSERT INTO demos(id,title,description,created) VALUES('d','Teste','','today')")
            db.execute("INSERT INTO versions VALUES('v','d','v1','today','.wav',1,?,'[]')", ("0"*64,))
        (store.home / "originals/v.wav").write_bytes(b"synthetic")
        archive = backup(store, self.root / "archive.zip")
        with self.assertRaises(Invalid):
            restore(archive, self.root / "restored")
        self.assertFalse((self.root / "restored").exists())

    def test_loopback_login_and_csrf(self):
        studio = Studio(self.root / "studio")
        with LocalServer(("127.0.0.1", 0), studio) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                base = "http://127.0.0.1:" + str(server.server_port)

                def request(method, path, payload=None, **headers):
                    conn = http.client.HTTPConnection("127.0.0.1", server.server_port)
                    try:
                        body = json.dumps(payload) if payload is not None else None
                        conn.request(method, path, body, {"Content-Type": "application/json", **headers})
                        reply = conn.getresponse()
                        return reply.status, reply.getheader("Set-Cookie"), json.loads(reply.read())
                    finally:
                        conn.close()

                self.assertEqual(request("GET", "/api/state")[0], 401)
                pin = (studio.store.home / "admin-login.txt").read_text()
                self.assertEqual(request("POST", "/api/login", {"password": pin}, Origin="https://example.test")[0], 403)
                status, cookie, body = request("POST", "/api/login", {"password": pin}, Origin=base)
                self.assertEqual(status, 200)
                for flag in ("Secure", "HttpOnly", "SameSite=Strict"):
                    self.assertIn(flag, cookie)
                cookie = cookie.split(";", 1)[0]
                self.assertEqual(request("GET", "/api/state", Cookie=cookie)[0], 200)
                self.assertEqual(request("POST", "/api/recipient", {"name":"Synthetic listener"}, Origin=base, Cookie=cookie)[0], 403)
                self.assertEqual(request("POST", "/api/recipient", {"name":"Synthetic listener"}, Origin=base,
                                         Cookie=cookie, **{"X-Studio-CSRF":body["csrf"]})[0], 200)
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
