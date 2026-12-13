"""Upload one encrypted snapshot to a restricted, team-owned My Drive folder."""

import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlencode, urlsplit

API = "www.googleapis.com"
FIELDS = "id,parents,trashed,shared,ownedByMe,size,sha256Checksum,mimeType"


def request(host, method, path, headers, body=None):
    # Never follow redirects with credentials or print API errors/session URLs.
    connection = http.client.HTTPSConnection(host, timeout=180)
    try:
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        if response.status not in (200, 201):
            raise ValueError("Drive request failed")
        payload = response.read()
        return response.getheader("Location"), json.loads(payload) if payload else {}
    finally:
        connection.close()


def require_private(item):
    if (item.get("shared") is not False or item.get("ownedByMe") is not True
            or item.get("trashed") is not False):
        raise ValueError("Expected private My Drive item")


def upload(archive, env):
    folder = env["DRIVE_FOLDER_ID"]
    if not re.fullmatch(r"[A-Za-z0-9_-]+", folder):
        raise ValueError("Invalid folder")
    with archive.open("rb") as data:
        if data.readline(64) != b"age-encryption.org/v1\n" or not data.readline(128).startswith((b"-> X25519 ", b"-> mlkem768x25519 ")):
            raise ValueError("Expected an age-encrypted snapshot")
        data.seek(0)
        checksum = hashlib.file_digest(data, "sha256").hexdigest()
    size = str(archive.stat().st_size)
    _, auth = request("oauth2.googleapis.com", "POST", "/token",
                      {"Content-Type": "application/x-www-form-urlencoded"},
                      urlencode({"client_id": env["DRIVE_CLIENT_ID"],
                                 "client_secret": env["DRIVE_CLIENT_SECRET"],
                                 "refresh_token": env["DRIVE_REFRESH_TOKEN"],
                                 "grant_type": "refresh_token"}))
    headers = {"Authorization": "Bearer " + auth["access_token"]}
    _, destination = request(API, "GET", f"/drive/v3/files/{folder}?fields={FIELDS}", headers)
    require_private(destination)
    if destination.get("mimeType") != "application/vnd.google-apps.folder":
        raise ValueError("Expected a folder")

    name = f"beta-{env['GITHUB_RUN_ID']}-{env['GITHUB_RUN_ATTEMPT']}-{env['GITHUB_SHA']}.dump.age"
    location, _ = request(API, "POST", f"/upload/drive/v3/files?uploadType=resumable&fields={FIELDS}",
                          {**headers, "Content-Type": "application/json",
                           "X-Upload-Content-Type": "application/octet-stream",
                           "X-Upload-Content-Length": size},
                          json.dumps({"parents": [folder], "name": name}))
    url = urlsplit(location)
    if url.scheme != "https" or url.netloc != API or not url.path.startswith("/upload/drive/"):
        raise ValueError("Unexpected upload endpoint")
    with archive.open("rb") as data:
        _, uploaded = request(API, "PUT", url.path + "?" + url.query,
                              {**headers, "Content-Type": "application/octet-stream",
                               "Content-Length": size}, data)
    require_private(uploaded)
    if (uploaded.get("sha256Checksum") != checksum or uploaded.get("size") != size
            or uploaded.get("parents") != [folder]):
        raise ValueError("Drive verification failed")


if __name__ == "__main__":
    try:
        upload(Path(sys.argv[1]), os.environ)
    except Exception:
        sys.exit("Encrypted upload or verification failed. Check OAuth, folder privacy and Drive capacity.")
    print("Encrypted backup verified.")
