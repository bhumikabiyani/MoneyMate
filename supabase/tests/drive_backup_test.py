"""Exercise upload boundaries without credentials, network calls or real data."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import drive_backup


class UploadTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "fixture.age"
        self.path.write_bytes(b"age-encryption.org/v1\n-> X25519 fixture\nsynthetic")
        self.env = dict(DRIVE_FOLDER_ID="folder", DRIVE_CLIENT_ID="client",
                        DRIVE_CLIENT_SECRET="secret", DRIVE_REFRESH_TOKEN="refresh",
                        GITHUB_RUN_ID="123", GITHUB_RUN_ATTEMPT="1", GITHUB_SHA="commit")
        private = dict(ownedByMe=True, shared=False, trashed=False)
        self.folder = dict(private, mimeType="application/vnd.google-apps.folder")
        self.result = dict(private, parents=["folder"], size=str(self.path.stat().st_size),
                           sha256Checksum=hashlib.sha256(self.path.read_bytes()).hexdigest())
        self.location = "https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture"
        self.calls = []

    def fake_request(self, host, method, path, headers, body=None):
        self.calls.append(method)
        if host == "oauth2.googleapis.com":
            return None, {"access_token": "short-lived"}
        self.assertEqual(host, "www.googleapis.com")
        if method == "GET":
            return None, self.folder
        if method == "POST":
            self.assertEqual(json.loads(body)["parents"], ["folder"])
            return self.location, {}
        self.assertEqual(body.read(), self.path.read_bytes())
        return None, self.result

    def upload(self):
        with patch.object(drive_backup, "request", self.fake_request):
            drive_backup.upload(self.path, self.env)

    def test_upload(self):
        self.upload()
        self.assertEqual(self.calls, ["POST", "GET", "POST", "PUT"])

    def test_hybrid_age_header(self):
        self.path.write_bytes(self.path.read_bytes().replace(b"X25519", b"mlkem768x25519"))
        self.result.update(size=str(self.path.stat().st_size),
                           sha256Checksum=hashlib.sha256(self.path.read_bytes()).hexdigest())
        self.upload()
        self.assertEqual(self.calls[-1], "PUT")

    def test_reject_plaintext_before_auth(self):
        self.path.write_bytes(b"PGDMP")
        with self.assertRaises(ValueError):
            self.upload()
        self.assertFalse(self.calls)

    def test_reject_shared_folder(self):
        self.folder["shared"] = True
        with self.assertRaises(ValueError):
            self.upload()
        self.assertEqual(self.calls, ["POST", "GET"])

    def test_reject_offsite_session(self):
        self.location = "https://example.org/upload/drive/test"
        with self.assertRaises(ValueError):
            self.upload()
        self.assertNotIn("PUT", self.calls)

    def test_reject_mismatched_result(self):
        for field in ("size", "sha256Checksum", "parents", "ownedByMe", "trashed", "shared"):
            with self.subTest(field=field), patch.dict(self.result, {field: None}):
                with self.assertRaises(ValueError):
                    self.upload()


if __name__ == "__main__":
    unittest.main()
