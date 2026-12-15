"""Queue check: look in the Drive inbox, dispatch the engine for new videos.

Runs in the public app repo, so these runs cost no Actions minutes.
Prints counts only: this repo is public and its logs are readable.
"""
import json
import os
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

TOKEN_URL = "https://oauth2.googleapis.com/token"
API = "https://www.googleapis.com/drive/v3"
ENGINE = os.environ.get("ENGINE_REPO", "baselcafka/jantem-engine")
INBOX = os.environ["INBOX_FOLDER_ID"]
GH = os.environ["GH_TOKEN"]
VIDEO_MIME_PREFIX = "video/"
STALE_HOURS = 4


def http(url, method="GET", body=None, headers=None):
    req = urllib.request.Request(url, method=method, data=body, headers=headers or {})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"{}")


def access_token():
    data = urllib.parse.urlencode({
        "client_id": os.environ["GOOGLE_CLIENT_ID"],
        "client_secret": os.environ["GOOGLE_CLIENT_SECRET"],
        "refresh_token": os.environ["GOOGLE_REFRESH_TOKEN"],
        "grant_type": "refresh_token",
    }).encode()
    return http(TOKEN_URL, "POST", data)["access_token"]


def list_inbox(tok):
    q = urllib.parse.quote(f"'{INBOX}' in parents and trashed = false")
    fields = urllib.parse.quote("files(id,name,mimeType,size,createdTime,appProperties,description)")
    url = f"{API}/files?q={q}&fields={fields}&pageSize=50&orderBy=createdTime"
    return http(url, headers={"Authorization": f"Bearer {tok}"}).get("files", [])


def mark(tok, file_id, props):
    body = json.dumps({"appProperties": props}).encode()
    http(f"{API}/files/{file_id}?fields=id", "PATCH", body,
         {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})


def read_options(f):
    """Options live in the file description ('jantem:{...}'); appProperties is
    capped at 124 bytes so it only carries the state."""
    raw = (f.get("description") or "").strip()
    if raw.startswith("jantem:"):
        try:
            return json.loads(raw[len("jantem:"):])
        except ValueError:
            return {}
    old = (f.get("appProperties") or {}).get("jantem_options")
    if old:
        try:
            return json.loads(old)
        except ValueError:
            return {}
    return {}


def dispatch(file_id, name, options=None):
    payload = {"file_id": file_id, "name": name, "options": options or {}}
    body = json.dumps({"event_type": "jantem-job", "client_payload": payload}).encode()
    http(f"https://api.github.com/repos/{ENGINE}/dispatches", "POST", body,
         {"Authorization": f"Bearer {GH}", "Accept": "application/vnd.github+json",
          "User-Agent": "jantem", "Content-Type": "application/json"})


def main():
    tok = access_token()
    files = list_inbox(tok)
    queued = 0
    for f in files:
        if not (f.get("mimeType") or "").startswith(VIDEO_MIME_PREFIX):
            continue
        state = (f.get("appProperties") or {}).get("jantem_state")
        if state in ("queued", "done"):
            continue
        if state == "error":
            continue
        opts = read_options(f)
        dispatch(f["id"], f.get("name", ""), opts)
        mark(tok, f["id"], {"jantem_state": "queued"})
        queued += 1
    print(f"inbox_files={len(files)} dispatched={queued}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
