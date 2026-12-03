import http.client
import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from uuid import uuid4
from zipfile import ZipFile
from unittest.mock import Mock, patch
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

    def test_marked_copies_keep_distinct_destinations_and_survive_catalog_deletion(self):
        media = Mock()
        media.inspect_audio.return_value = {"sha256":hashlib.sha256(b"original").hexdigest(),"duration":82,"peaks":[]}
        def export_marked(source, target, keys, version, copy):
            self.assertEqual(source.read_bytes(), b"original")
            target.write_bytes(b"marked WAV")
            return copy.replace("-", "")
        media.export_marked.side_effect = export_marked
        studio = Studio(self.root / "live", cloud=Mock(), media=media)
        source = self.root / "track.wav"
        source.write_bytes(b"original")
        version = studio.import_audio(source, {"title":"Margem","label":"v1"})["id"]
        spec = {"id":str(uuid4()),"version":version,"destination":"SoundCloud"}
        first = studio.export_copy(spec)
        self.assertEqual(studio.export_copy(spec), first)
        second = studio.export_copy({**spec,"id":str(uuid4()),"destination":"Estúdio X"})
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(media.export_marked.call_count, 2)
        with self.assertRaises(Invalid):
            studio.export_copy({**spec,"destination":"Outro destino"})
        report = {"sha256":"fixture","candidates":[first["id"].replace("-", "")],"raw":"","status":"candidates"}
        media.detect.return_value = report
        with studio.store.connect() as db:
            db.execute("DELETE FROM demos")
        found = studio.investigate(self.root / "evidence.wav", False)
        self.assertEqual(found["status"], "match")
        self.assertEqual([(m["destination"],m["title"],m["label"]) for m in found["matches"]],
                         [("SoundCloud","Margem","v1")])
        self.assertEqual(studio.copy_path(first["id"]).read_bytes(), b"marked WAV")
        studio.cloud.call.assert_not_called()
        for key in ("payload-hmac.key","audiowmark.key"):
            (studio.store.home / "keys" / key).write_bytes(b"fixture")
        archive = backup(studio.store, self.root / "marked.zip")
        restored = self.root / "restored"
        restore(archive, restored)
        self.assertEqual(Studio(restored, cloud=Mock()).copy_path(first["id"]).read_bytes(), b"marked WAV")

    def test_access_session_uses_the_public_origin_and_sign_out(self):
        studio = Studio(self.root / "live", cloud=Mock())
        proof = self.root / "studio-proof"
        proof.write_text("a" * 64)
        origin = "https://studio.example.test"
        headers = {"Host":"studio.example.test", "X-OpenWaves-Studio-Proof":"a" * 64,
                   "X-OpenWaves-Studio-CSRF":"b" * 64}
        env = {"OPENWAVES_STUDIO_ORIGIN":origin,"OPENWAVES_STUDIO_PROOF_FILE":str(proof)}
        with patch.dict(os.environ, env), LocalServer(("127.0.0.1",0),studio) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            conn = http.client.HTTPConnection("127.0.0.1",server.server_port,timeout=2)
            try:
                conn.request("GET","/api/state",headers={"Host":headers["Host"]})
                response = conn.getresponse()
                self.assertEqual(response.status,403)
                response.read()
                conn.request("GET","/api/state",headers=headers)
                response = conn.getresponse()
                self.assertEqual(response.status,200)
                self.assertEqual(json.loads(response.read())["csrf"],"b" * 64)
                conn.request("GET","/api/state",headers=headers)
                response = conn.getresponse()
                self.assertEqual(response.status,200)
                response.read()
                self.assertEqual(studio.store.rows("SELECT action FROM history"),
                                 [{"action":"Entrada no Studio com Google"}])
                conn.request("POST","/api/logout","{}",{**headers,"Origin":origin})
                response = conn.getresponse()
                self.assertEqual(response.status,403)
                response.read()
                conn.request("POST","/api/logout","{}",{**headers,"Origin":origin,"X-Studio-CSRF":"b" * 64})
                response = conn.getresponse()
                self.assertEqual(response.status,200)
                self.assertEqual(json.loads(response.read())["logout"],"/cdn-cgi/access/logout")
                self.assertEqual(studio.store.rows("SELECT action FROM history ORDER BY id"),[
                    {"action":"Entrada no Studio com Google"}, {"action":"Saída do Studio com Google"}])
            finally:
                conn.close()
                server.shutdown()
                thread.join()

    def test_primary_version_persists_and_drives_playlist_shares(self):
        studio = Studio(self.root / "live", cloud=Mock())
        demo, other, older, latest, foreign = [str(uuid4()) for _ in range(5)]
        with studio.store.connect() as db:
            db.executemany("INSERT INTO demos(id,title,description,created) VALUES(?,?,?,?)",
                           ((demo,"Faixa","","today"),(other,"Outra","","today")))
            db.executemany("INSERT INTO versions VALUES(?,?,?,?,?,?,?,?)", (
                (older,demo,"v1","1",".wav",10,"hash","[1]"),
                (latest,demo,"v2","2",".wav",12,"hash","[1]"),
                (foreign,other,"v1","1",".wav",10,"hash","[1]"),
            ))
        playlist = studio.playlist({"title":"Playlist","items":[demo]})["id"]
        with self.assertRaises(Invalid):
            studio.set_primary_version({"demo":demo,"version":foreign})
        studio.set_primary_version({"demo":demo,"version":older})
        reopened = Studio(studio.store.home, cloud=Mock())
        selected = next(item for item in reopened.state()["demos"] if item["id"] == demo)
        self.assertEqual(selected["primary_version_id"], older)
        summary = reopened.state(include_checksums=False, sections={"versions"})
        self.assertEqual(set(summary), {"versions"})
        self.assertNotIn("sha256", summary["versions"][0])
        recipient = reopened.recipient({"name":"Ouvinte"})["id"]
        reopened.share({"recipient":recipient,"mode":"link","playlists":[playlist],"maxSessions":1,"sessionMinutes":60})
        self.assertEqual(reopened.state()["shareTracks"][0]["version_id"], older)

    def test_playlist_edit_retains_only_its_own_archived_tracks_and_can_save_empty(self):
        studio = Studio(self.root / "live", cloud=Mock())
        active, member, unrelated = [str(uuid4()) for _ in range(3)]
        with studio.store.connect() as db:
            db.executemany("INSERT INTO demos(id,title,description,created,archived) VALUES(?,?,'','today',?)",
                           ((active, "Ativa", 0), (member, "Membro", 0), (unrelated, "Outra", 1)))
        playlist = studio.playlist({"title":"Original", "items":[member, active]})["id"]
        with studio.store.connect() as db:
            db.execute("UPDATE demos SET archived=1 WHERE id=?", (member,))

        def members():
            return [row["demo_id"] for row in studio.store.rows(
                "SELECT demo_id FROM playlist_items WHERE playlist_id=? ORDER BY position", (playlist,))]

        studio.playlist({"id":playlist, "title":"Editada", "items":[active, member]})
        self.assertEqual(members(), [active, member])
        with self.assertRaises(Invalid):
            studio.playlist({"id":playlist, "title":"Inválida", "items":[member, unrelated]})
        with self.assertRaises(Invalid):
            studio.playlist({"id":playlist, "title":"Inválida"})
        self.assertEqual(members(), [active, member])
        self.assertEqual(studio.store.one("SELECT title FROM playlists WHERE id=?", (playlist,))["title"], "Editada")
        studio.playlist({"id":playlist, "title":"Só arquivada", "items":[member]})
        self.assertEqual(members(), [member])
        studio.playlist({"id":playlist, "title":"Vazia", "items":[]})
        studio.playlist({"id":playlist, "title":"Renomeada", "items":[]})
        self.assertEqual(members(), [])
        self.assertEqual(studio.store.one("SELECT title FROM playlists WHERE id=?", (playlist,))["title"], "Renomeada")
        with self.assertRaises(Invalid):
            studio.playlist({"title":"Nova sem faixas", "items":[]})
        with self.assertRaises(Invalid):
            studio.playlist({"title":"Nova com arquivada", "items":[member]})

    def test_multi_version_deletion_restores_audio_after_disk_error(self):
        media = Mock()
        media.inspect_audio.return_value = {"duration":2,"sha256":"hash","peaks":[1]}
        studio = Studio(self.root / "live", cloud=Mock(), media=media)
        source = self.root / "input.wav"
        source.write_bytes(b"version 1")
        first = studio.import_audio(source, {"title":"Faixa", "label":"v1"})["id"]
        demo = studio.state()["demos"][0]["id"]
        source.write_bytes(b"version 2")
        second = studio.import_audio(source, {"demo_id":demo, "label":"v2"})["id"]
        originals = studio.store.home / "originals"
        unlink, rename = Path.unlink, Path.rename
        attempted = set()

        def fail_second(path, action, *args, **kwargs):
            if path.parent == originals:
                attempted.add(path)
                if len(attempted) == 2:
                    raise PermissionError("fixture")
            return action(path, *args, **kwargs)

        with patch.object(Path,"unlink",lambda path,*a,**kw:fail_second(path,unlink,*a,**kw)):
            with patch.object(Path,"rename",lambda path,*a,**kw:fail_second(path,rename,*a,**kw)):
                result = studio.delete({"kind":"demos", "ids":[demo]})
        self.assertIn(demo, result["failed"])
        self.assertEqual((originals / (first+".wav")).read_bytes(), b"version 1")
        self.assertEqual((originals / (second+".wav")).read_bytes(), b"version 2")
        self.assertEqual(len(studio.state()["versions"]), 2)

    def test_startup_recovers_interrupted_removal(self):
        media = Mock()
        media.inspect_audio.return_value = {"duration":2,"sha256":"hash","peaks":[1]}
        studio = Studio(self.root / "live", cloud=Mock(), media=media)
        source = self.root / "input.wav"
        source.write_bytes(b"original")
        version = studio.import_audio(source, {"title":"Faixa", "label":"v1"})["id"]
        original = studio.store.home / "originals" / (version + ".wav")
        staging = studio.store.home / "pending-delete" / "originals"
        staging.mkdir(parents=True)
        original.rename(staging / original.name)
        orphan = staging / (str(uuid4()) + ".wav")
        orphan.write_bytes(b"already removed")
        Store(studio.store.home)
        self.assertEqual(original.read_bytes(), b"original")
        self.assertEqual(list(staging.iterdir()), [])

    def test_cached_preview_remains_available_while_another_is_prepared(self):
        store = Store(self.root / "live")
        studio = Studio(store.home, cloud=Mock())
        version = str(uuid4())
        with store.connect() as db:
            db.execute("INSERT INTO demos(id,title,description,created) VALUES('d','Faixa','','today')")
            db.execute("INSERT INTO versions VALUES(?,'d','v1','today','.wav',2,'hash','[1]')", (version,))
        folder = store.home / "previews"
        folder.mkdir()
        (folder / (version + ".mp3")).write_bytes(b"fixture")
        with LocalServer(("127.0.0.1",0),studio) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            conn = http.client.HTTPConnection("127.0.0.1",server.server_port,timeout=2)
            try:
                password = (store.home / "admin-login.txt").read_text()
                conn.request("POST","/api/login",json.dumps({"password":password}),
                             {"Content-Type":"application/json","Origin":f"http://127.0.0.1:{server.server_port}"})
                login = conn.getresponse()
                cookie = login.getheader("Set-Cookie").split(";",1)[0]
                login.read()
                with server.preview_lock:
                    conn.request("GET","/api/preview/"+version,headers={"Cookie":cookie,"Range":"bytes=0-2"})
                    preview = conn.getresponse()
                    self.assertEqual(preview.status,206)
                    self.assertEqual(preview.read(),b"fix")
            finally:
                conn.close()
                server.shutdown()
                thread.join()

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

    def test_recipient_email_can_be_added_without_changing_existing_invite(self):
        studio = Studio(self.root / "live", cloud=Mock())
        recipient = studio.recipient({"name":"Ouvinte"})["id"]
        with studio.store.connect() as db:
            db.execute("""INSERT INTO shares(id,recipient_id,recipient,email,mode,max_sessions,session_minutes,allow_seek,created)
                          VALUES('s',?,'Ouvinte','','link',1,60,1,'today')""", (recipient,))
        email = {"id":recipient, "email":"ouvinte@example.test"}
        self.assertEqual(studio.add_recipient_email(email), email)
        self.assertEqual(studio.add_recipient_email(email), email)
        with self.assertRaises(Invalid):
            studio.add_recipient_email({"id":recipient, "email":"outro@example.test"})
        self.assertEqual(studio._share("s")["email"], "")

    def test_recipient_edit_preserves_saved_invites_and_uses_current_email_for_new_invites(self):
        cloud = Mock()
        studio = Studio(self.root / "live", cloud=cloud)
        track, version = str(uuid4()), str(uuid4())
        with studio.store.connect() as db:
            db.execute("INSERT INTO demos(id,title,description,created) VALUES(?,'Faixa','','today')", (track,))
            db.execute("INSERT INTO versions VALUES(?,?, 'v1','today','.wav',10,'hash','[]')", (version, track))
        recipient = studio.recipient({"name":"Ouvinte", "email":"anterior@example.test"})["id"]
        invite = {"recipient":recipient,"mode":"google","versions":[version],"maxSessions":1,"sessionMinutes":60}
        published = studio.share(invite)["id"]
        with studio.store.connect() as db:
            db.execute("UPDATE shares SET status='active' WHERE id=?", (published,))
        draft = studio.share(invite)["id"]
        with self.assertRaises(Invalid):
            studio.edit_recipient({"id":recipient,"name":"Atualizado","email":"inválido"})
        self.assertEqual(studio.edit_recipient({"id":recipient,"name":"Atualizado","email":"atual@example.test"}),
                         {"id":recipient})
        self.assertEqual(studio.share({**invite, "id":draft}), {"id":draft})
        for existing in (published, draft):
            share = studio._share(existing)
            self.assertEqual((share["recipient"], share["email"]), ("Ouvinte", "anterior@example.test"))
        new_share = studio._share(studio.share(invite)["id"])
        self.assertEqual((new_share["recipient"], new_share["email"]), ("Atualizado", "atual@example.test"))
        cloud.call.assert_not_called()

    def test_edit_track_preserves_versions_and_interruptible_distribution(self):
        cloud = Mock()
        studio = Studio(self.root / "live", cloud=cloud)
        track, version = str(uuid4()), str(uuid4())
        with studio.store.connect() as db:
            db.execute("INSERT INTO demos(id,title,description,created) VALUES(?,'Faixa','Descrição','today')", (track,))
            db.execute("INSERT INTO versions VALUES(?,?, 'v1','today','.wav',10,'hash','[]')", (version, track))
        recipient = studio.recipient({"name":"Ouvinte"})["id"]
        invitation = studio.share({"recipient":recipient,"mode":"link","versions":[version],
                                  "maxSessions":1,"sessionMinutes":60})["id"]
        self.assertEqual(studio.edit_track({"id":track,"title":" Título ","description":""}), {"id":track})
        self.assertEqual(studio.store.one("SELECT title,description FROM demos WHERE id=?", (track,)),
                         {"title":"Título", "description":""})
        with studio.store.connect() as db:
            db.execute("UPDATE share_tracks SET watermark=? WHERE share_id=?", ("f"*32, invitation))
        with self.assertRaisesRegex(Invalid, "publicação pendente"):
            studio.edit_track({"id":track,"title":"Outro"})
        with studio.store.connect() as db:
            db.execute("UPDATE shares SET status='active' WHERE id=?", (invitation,))
        studio.edit_track({"id":track,"title":"Outro"})
        self.assertEqual(studio.store.one("SELECT id,sha256 FROM versions WHERE id=?", (version,)),
                         {"id":version, "sha256":"hash"})
        with studio.store.connect() as db:
            studio.store.log(db, "Demo arquivada", track)
        self.assertEqual(studio.state(sections={"history"})["history"][0]["action"], "Faixa arquivada")
        cloud.call.assert_not_called()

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

    def test_publication_retry_sends_only_missing_files(self):
        studio = Studio(self.root / "live", cloud=Mock())
        uploaded_file = self.root / "seg00000.ts"
        pending_file = self.root / "index.m3u8"
        pending_file.write_bytes(b"synthetic manifest")
        digest = hashlib.sha256(pending_file.read_bytes()).hexdigest()
        requests = []

        def call(method, path, payload=None, file=None):
            requests.append((method, path))
            if path.endswith("/ready"):
                self.assertEqual(payload["objects"], [
                    ("track", "seg00000.ts", "0"*64), ("track", "index.m3u8", digest)
                ])
                return {"ready": [0]}
            if path == "shares":
                return {"publicAlias": "faixa-012abc"}
            if method == "PUT":
                self.assertEqual(file.read(), b"synthetic manifest")
            return {}

        alias = studio.upload_package(call, "fixture", {}, [
            ("track", uploaded_file, "0"*64), ("track", pending_file, digest)
        ])
        self.assertEqual(alias, "faixa-012abc")
        self.assertEqual(requests, [
            ("POST", "shares"), ("POST", "shares/fixture/ready"),
            ("PUT", "shares/fixture/tracks/track/objects/index.m3u8"), ("POST", "shares/fixture/publish"),
        ])

    def test_recover_uses_public_alias_and_retains_it_offline(self):
        cloud = Mock(listener="https://play.example.test")
        studio = Studio(self.root / "live", cloud=cloud)
        with studio.store.connect() as db:
            db.execute("INSERT INTO recipients(id,name,email) VALUES('r','Teste','')")
            db.execute("""INSERT INTO shares(id,recipient_id,recipient,email,mode,max_sessions,session_minutes,allow_seek,created,status)
                          VALUES('s','r','Teste','','link',1,60,1,'today','active')""")
        cloud.call.side_effect = Offline("Distribuição indisponível")
        with self.assertRaises(Offline):
            studio.link({"id": "s"})
        cloud.call.side_effect = None
        cloud.call.return_value = {"registered": True, "publicAlias": "faixa-012abc"}
        token, code = studio.store.token("s"), studio.store.invite_code("s")
        url = cloud.listener + "/listen/faixa-012abc#" + token
        self.assertEqual(studio.link({"id": "s"}), {"url": url, "inviteCode": code})
        cloud.call.side_effect = Offline("Distribuição indisponível")
        reopened = Studio(self.root / "live", cloud=cloud)
        self.assertEqual(reopened.link({"id": "s"}), {"url": url, "inviteCode": None})

    def fixed_code_share(self):
        cloud = Mock(listener="https://play.example.test")
        media = Mock()
        studio = Studio(self.root / "live", cloud=cloud, media=media)
        source = self.root / "synthetic.wav"
        source.write_bytes(b"synthetic fixture")
        media.inspect_audio.return_value = {
            "sha256": hashlib.sha256(source.read_bytes()).hexdigest(), "duration": 1, "peaks": [0.5],
        }

        def render(audio, dest, *args):
            dest.mkdir()
            hashes = {}
            for name in ("seg00000.ts", "index.m3u8"):
                payload = name.encode()
                (dest / name).write_bytes(payload)
                hashes[name] = hashlib.sha256(payload).hexdigest()
            return {"manifest": "index.m3u8", "segments": ["seg00000.ts"], "hashes": hashes,
                    "payload": "0" * 32, "duration": 1}

        media.render.side_effect = render
        version = studio.import_audio(source, {"title": "Teste", "label": "v1"})["id"]
        recipient = studio.recipient({"name": "Teste"})["id"]
        share = studio.share({"versions": [version], "recipient": recipient, "mode": "code",
                              "sessionMinutes": 60, "maxSessions": 1})
        return studio, share, cloud

    def test_blank_fixed_code_generates_a_stable_separate_code(self):
        studio, share, cloud = self.fixed_code_share()
        remote_codes = []
        alias = {"publicAlias": "faixa-012abc"}

        def call(method, path, payload=None, file=None):
            if path == "shares":
                remote_codes.append(payload["code"])
                return alias
            if path.endswith("/ready"):
                return {"ready": []}
            if path.endswith("/publish") and len(remote_codes) == 1:
                raise Offline("Tente novamente.")
            if path.endswith("/invite-code"):
                return {**alias, "registered": True}
            return {}

        cloud.call.side_effect = call
        with self.assertRaises(Offline):
            studio.publish({**share, "code": ""})
        reopened = Studio(studio.store.home, cloud=cloud)
        result = reopened.publish(share)
        self.assertEqual(remote_codes, [result["fixedCode"], result["fixedCode"]])
        self.assertNotEqual(result["fixedCode"], result["inviteCode"])
        self.assertEqual(reopened.link(share), result)
        self.assertEqual(reopened.publish(share), result)

    def test_manual_fixed_code_retry_displays_only_the_verified_code(self):
        studio, share, cloud = self.fixed_code_share()
        manual = "codigo de teste"
        alias = {"publicAlias": "faixa-012abc"}

        def call(method, path, payload=None, file=None):
            if path == "shares":
                if payload["code"] != manual:
                    raise Offline("Convite já registrado com outro código.", 409)
                return alias
            if path.endswith("/ready"):
                return {"ready": []}
            if path.endswith("/invite-code"):
                return {**alias, "registered": True}
            return {}

        cloud.call.side_effect = call
        # Simulate a legacy draft already registered remotely with a manual code.
        with self.assertRaises(Offline) as failed:
            studio.publish(share)
        self.assertEqual(failed.exception.status, 409)
        result = studio.publish({**share, "code": manual})
        self.assertEqual(result["fixedCode"], manual)
        reopened = Studio(studio.store.home, cloud=cloud)
        self.assertNotIn("fixedCode", reopened.link(share))
        self.assertNotIn("fixedCode", reopened.publish({**share, "code": "outro código"}))
        self.assertEqual(reopened.publish({**share, "code": manual}), result)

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
                with studio.store.connect() as db:
                    db.execute("INSERT INTO demos(id,title,description,created) VALUES('faixa','Original','','today')")
                track_edit_args = {"id":"faixa","title":"Atualizada"}
                self.assertEqual(request("POST", "/api/track-edit", track_edit_args, Origin=base)[0], 401)
                pin = (studio.store.home / "admin-login.txt").read_text()
                self.assertEqual(request("POST", "/api/login", {"password": pin}, Origin="https://example.test")[0], 403)
                status, cookie, body = request("POST", "/api/login", {"password": pin}, Origin=base)
                self.assertEqual(status, 200)
                self.assertEqual(studio.store.rows("SELECT action FROM history"),[{"action":"Entrada local no Studio"}])
                for flag in ("Secure", "HttpOnly", "SameSite=Strict"):
                    self.assertIn(flag, cookie)
                cookie = cookie.split(";", 1)[0]
                self.assertEqual(request("GET", "/api/state", Cookie=cookie)[0], 200)
                self.assertEqual(request("POST", "/api/recipient", {"name":"Synthetic listener"}, Origin=base, Cookie=cookie)[0], 403)
                csrf = {"X-Studio-CSRF":body["csrf"]}
                status, _, recipient = request("POST", "/api/recipient", {"name":"Synthetic listener"},
                                               Origin=base, Cookie=cookie, **csrf)
                self.assertEqual(status, 200)
                edits = (("track-edit", track_edit_args), ("recipient-edit", {**recipient,"name":"Atualizado"}))
                for action, payload in edits:
                    with self.subTest(action=action):
                        self.assertEqual(request("POST", "/api/"+action, payload, Origin=base, Cookie=cookie)[0], 403)
                        status, _, result = request("POST", "/api/"+action, payload, Origin=base, Cookie=cookie, **csrf)
                        self.assertEqual((status, result), (200, {"id":payload["id"]}))
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
