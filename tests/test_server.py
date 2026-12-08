import io
import json
import tempfile
import unittest
from pathlib import Path

import server


class DummySocket:
    def __init__(self, raw_request: bytes):
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()

    def makefile(self, mode: str, *args, **kwargs):
        return self._rfile if "r" in mode else self._wfile

    def sendall(self, data: bytes):
        self._wfile.write(data)


def dispatch_request(method: str, path: str, body=None):
    raw_body = b"" if body is None else json.dumps(body).encode("utf-8")
    headers = [f"{method} {path} HTTP/1.1", "Host: localhost"]
    if body is not None:
        headers.append("Content-Type: application/json")
        headers.append(f"Content-Length: {len(raw_body)}")
    raw_req = ("\r\n".join(headers) + "\r\n\r\n").encode("utf-8") + raw_body
    sock = DummySocket(raw_req)
    server.NovelAppHandler(sock, ("127.0.0.1", 0), None)
    raw_resp = sock._wfile.getvalue()
    head, _, resp_body = raw_resp.partition(b"\r\n\r\n")
    status_line = head.splitlines()[0].decode("utf-8")
    status_code = int(status_line.split()[1])
    return status_code, resp_body


class ServerHandlerTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        tmp_data = Path(self.tmpdir.name)
        self.orig_paths = (
            server.DATA_DIR,
            server.BOOKS_PATH,
            server.PROFILE_PATH,
            server.SETTINGS_PATH,
        )
        server.DATA_DIR = tmp_data
        server.BOOKS_PATH = tmp_data / "books.json"
        server.PROFILE_PATH = tmp_data / "profile.json"
        server.SETTINGS_PATH = tmp_data / "settings.json"
        server.ensure_data_files()

    def tearDown(self):
        (
            server.DATA_DIR,
            server.BOOKS_PATH,
            server.PROFILE_PATH,
            server.SETTINGS_PATH,
        ) = self.orig_paths
        self.tmpdir.cleanup()

    def test_state_and_book_rating_persistence(self):
        status, body = dispatch_request("GET", "/api/state")
        self.assertEqual(status, 200)
        state = json.loads(body.decode("utf-8"))
        self.assertGreaterEqual(len(state["books"]), 20)
        self.assertFalse(state["settings"]["hasApiKey"])

        status, body = dispatch_request(
            "POST", "/api/books/rate", {"id": "minglong", "userRating": "liked", "userNote": "稳"}
        )
        self.assertEqual(status, 200)
        rated = json.loads(body.decode("utf-8"))
        self.assertEqual(rated["book"]["userRating"], "liked")

        _, after_body = dispatch_request("GET", "/api/state")
        after = json.loads(after_body.decode("utf-8"))
        minglong = next(b for b in after["books"] if b["id"] == "minglong")
        self.assertEqual(minglong["userRating"], "liked")
        self.assertEqual(minglong["userNote"], "稳")

    def test_settings_masks_api_key_and_blocks_data_static_access(self):
        status, body = dispatch_request(
            "POST",
            "/api/settings",
            {"baseUrl": "https://api.deepseek.com/v1", "model": "deepseek-chat", "apiKey": "sk-secret123456"},
        )
        self.assertEqual(status, 200)
        saved = json.loads(body.decode("utf-8"))
        self.assertTrue(saved["settings"]["hasApiKey"])
        self.assertNotIn("sk-secret123456", body.decode("utf-8"))
        self.assertEqual(saved["settings"]["maskedApiKey"], "sk-s...3456")

        status, _ = dispatch_request("GET", "/data/settings.json")
        self.assertEqual(status, 403)

    def test_serves_static_index_and_extracts_json_array(self):
        status, body = dispatch_request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("寻书斋", body.decode("utf-8"))

        raw = '```json\n[{"title": "测试书", "author": "测试作者"}]\n```'
        parsed = server.extract_json_array(raw)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["title"], "测试书")


if __name__ == "__main__":
    unittest.main()
