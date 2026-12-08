#!/usr/bin/env python3
"""
Local HTTP server and AI proxy for the Novel Recommender web app.
Uses only Python 3 standard library modules.
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import sys
import urllib.error
import urllib.request
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parent
DATA_DIR = ROOT_DIR / "data"
SEED_BOOKS_PATH = DATA_DIR / "seed_books.json"
SEED_PROFILE_PATH = DATA_DIR / "seed_profile.json"
BOOKS_PATH = DATA_DIR / "books.json"
PROFILE_PATH = DATA_DIR / "profile.json"
SETTINGS_PATH = DATA_DIR / "settings.json"

DEFAULT_SETTINGS = {
    "baseUrl": "https://api.deepseek.com/v1",
    "model": "deepseek-chat",
    "apiKey": "",
}


def ensure_data_files() -> None:
    """Initialize live JSON storage files from seed templates if absent."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not BOOKS_PATH.exists():
        BOOKS_PATH.write_text(SEED_BOOKS_PATH.read_text(encoding="utf-8"), encoding="utf-8")
    if not PROFILE_PATH.exists():
        PROFILE_PATH.write_text(SEED_PROFILE_PATH.read_text(encoding="utf-8"), encoding="utf-8")
    if not SETTINGS_PATH.exists():
        SETTINGS_PATH.write_text(json.dumps(DEFAULT_SETTINGS, ensure_ascii=False, indent=2), encoding="utf-8")


def read_json(path: Path, fallback: Any) -> Any:
    if not path.exists():
        return fallback
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return fallback


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def mask_api_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 8:
        return "*" * len(key)
    return f"{key[:4]}...{key[-4:]}"


def extract_json_array(text: str) -> list[dict[str, Any]]:
    """Parse a JSON array from an LLM response, tolerating markdown fences."""
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
    except json.JSONDecodeError:
        pass

    bracket_start = cleaned.find("[")
    bracket_end = cleaned.rfind("]")
    if bracket_start != -1 and bracket_end > bracket_start:
        snippet = cleaned[bracket_start : bracket_end + 1]
        parsed = json.loads(snippet)
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]

    raise ValueError("AI 返回格式不是有效的 JSON 数组")


def call_openai_compatible(base_url: str, api_key: str, model: str, prompt: str) -> str:
    """Call an OpenAI-compatible /chat/completions endpoint."""
    endpoint = base_url.rstrip("/")
    if not endpoint.endswith("/chat/completions"):
        endpoint = f"{endpoint}/chat/completions"

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": "你是一个严谨的中文网文推荐顾问，严格输出合法 JSON。"},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.4,
    }
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_text = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"模型接口返回错误 ({exc.code}): {err_text[:300]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"无法连接模型接口: {exc.reason}") from exc

    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError("模型接口未返回 choices 内容")
    return choices[0].get("message", {}).get("content", "")


class NovelAppHandler(BaseHTTPRequestHandler):
    """Serve static frontend assets and local JSON/AI API routes."""

    server_version = "NovelRecommender/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep terminal logs concise.
        sys.stderr.write(f"[http] {self.address_string()} - {format % args}\n")

    def send_json(self, status: int, payload: Any) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_body_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw)

    def do_GET(self) -> None:
        ensure_data_files()
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/state":
            books = read_json(BOOKS_PATH, [])
            profile = read_json(PROFILE_PATH, {})
            settings = read_json(SETTINGS_PATH, DEFAULT_SETTINGS)
            self.send_json(
                HTTPStatus.OK,
                {
                    "books": books,
                    "profile": profile,
                    "settings": {
                        "baseUrl": settings.get("baseUrl", ""),
                        "model": settings.get("model", ""),
                        "hasApiKey": bool(settings.get("apiKey")),
                        "maskedApiKey": mask_api_key(settings.get("apiKey", "")),
                    },
                },
            )
            return

        if path == "/api/export":
            books = read_json(BOOKS_PATH, [])
            profile = read_json(PROFILE_PATH, {})
            self.send_json(HTTPStatus.OK, {"books": books, "profile": profile})
            return

        self.serve_static(path)

    def do_POST(self) -> None:
        ensure_data_files()
        path = urlparse(self.path).path
        try:
            data = self.read_body_json()
        except json.JSONDecodeError:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "请求体不是合法 JSON"})
            return

        if path == "/api/books":
            books = read_json(BOOKS_PATH, [])
            if not isinstance(data, dict) or not data.get("title"):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "缺少书名"})
                return
            book_id = data.get("id") or re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff]+", "-", data["title"]).strip("-")
            data["id"] = book_id
            existing_idx = next((i for i, b in enumerate(books) if b.get("id") == book_id), None)
            if existing_idx is not None:
                books[existing_idx] = {**books[existing_idx], **data}
            else:
                books.insert(0, data)
            write_json(BOOKS_PATH, books)
            self.send_json(HTTPStatus.OK, {"books": books, "saved": data})
            return

        if path == "/api/books/rate":
            book_id = data.get("id")
            rating = data.get("userRating", "unread")
            note = data.get("userNote")
            books = read_json(BOOKS_PATH, [])
            updated = None
            for book in books:
                if book.get("id") == book_id:
                    book["userRating"] = rating
                    if note is not None:
                        book["userNote"] = note
                    updated = book
                    break
            if updated is None:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "未找到对应书籍"})
                return
            write_json(BOOKS_PATH, books)
            self.send_json(HTTPStatus.OK, {"book": updated, "books": books})
            return

        if path == "/api/books/delete":
            book_id = data.get("id")
            books = read_json(BOOKS_PATH, [])
            new_books = [b for b in books if b.get("id") != book_id]
            write_json(BOOKS_PATH, new_books)
            self.send_json(HTTPStatus.OK, {"books": new_books})
            return

        if path == "/api/profile":
            profile = read_json(PROFILE_PATH, {})
            profile.update(data)
            write_json(PROFILE_PATH, profile)
            self.send_json(HTTPStatus.OK, {"profile": profile})
            return

        if path == "/api/settings":
            settings = read_json(SETTINGS_PATH, DEFAULT_SETTINGS.copy())
            if "baseUrl" in data:
                settings["baseUrl"] = str(data["baseUrl"]).strip()
            if "model" in data:
                settings["model"] = str(data["model"]).strip()
            if data.get("apiKey"):
                settings["apiKey"] = str(data["apiKey"]).strip()
            if data.get("clearApiKey"):
                settings["apiKey"] = ""
            write_json(SETTINGS_PATH, settings)
            self.send_json(
                HTTPStatus.OK,
                {
                    "settings": {
                        "baseUrl": settings.get("baseUrl", ""),
                        "model": settings.get("model", ""),
                        "hasApiKey": bool(settings.get("apiKey")),
                        "maskedApiKey": mask_api_key(settings.get("apiKey", "")),
                    }
                },
            )
            return

        if path == "/api/import":
            if isinstance(data.get("books"), list):
                write_json(BOOKS_PATH, data["books"])
            if isinstance(data.get("profile"), dict):
                write_json(PROFILE_PATH, data["profile"])
            self.send_json(
                HTTPStatus.OK,
                {"books": read_json(BOOKS_PATH, []), "profile": read_json(PROFILE_PATH, {})},
            )
            return

        if path == "/api/reset":
            BOOKS_PATH.write_text(SEED_BOOKS_PATH.read_text(encoding="utf-8"), encoding="utf-8")
            PROFILE_PATH.write_text(SEED_PROFILE_PATH.read_text(encoding="utf-8"), encoding="utf-8")
            self.send_json(
                HTTPStatus.OK,
                {"books": read_json(BOOKS_PATH, []), "profile": read_json(PROFILE_PATH, {})},
            )
            return

        if path == "/api/test-ai":
            settings = read_json(SETTINGS_PATH, DEFAULT_SETTINGS)
            api_key = str(data.get("apiKey") or settings.get("apiKey") or "").strip()
            base_url = str(data.get("baseUrl") or settings.get("baseUrl") or "").strip()
            model = str(data.get("model") or settings.get("model") or "").strip()
            if not api_key or not base_url or not model:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "请先填写 Base URL、模型名称和 API Key"})
                return
            try:
                reply = call_openai_compatible(base_url, api_key, model, '请只回复 JSON 数组：[{"status": "ok"}]')
                self.send_json(HTTPStatus.OK, {"ok": True, "reply": reply[:200]})
            except RuntimeError as exc:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})
            return

        if path == "/api/ai-recommend":
            settings = read_json(SETTINGS_PATH, DEFAULT_SETTINGS)
            api_key = settings.get("apiKey", "").strip()
            base_url = settings.get("baseUrl", "").strip()
            model = settings.get("model", "").strip()
            prompt = str(data.get("prompt") or "").strip()
            if not api_key or not base_url or not model:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "尚未配置大模型 API Key，请前往「设置」页配置，或直接复制提示词到外部 AI 使用。"},
                )
                return
            if not prompt:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "缺少推荐提示词"})
                return
            try:
                raw_reply = call_openai_compatible(base_url, api_key, model, prompt)
                items = extract_json_array(raw_reply)
                self.send_json(HTTPStatus.OK, {"recommendations": items, "raw": raw_reply})
            except (RuntimeError, ValueError) as exc:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "接口不存在"})

    def serve_static(self, req_path: str) -> None:
        clean_path = req_path.lstrip("/") or "index.html"
        # Protect local settings/secrets and traversal paths.
        if clean_path.startswith("data/") or ".." in clean_path:
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return

        target = (ROOT_DIR / clean_path).resolve()
        if ROOT_DIR not in target.parents and target != ROOT_DIR:
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return
        if target.is_dir():
            target = target / "index.html"
        if not target.exists() or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not Found")
            return

        mime, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".js":
            mime = "application/javascript; charset=utf-8"
        elif target.suffix == ".css":
            mime = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            mime = "text/html; charset=utf-8"

        raw = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def main() -> None:
    ensure_data_files()
    port = int(os.environ.get("PORT", "8765"))
    server = ThreadingHTTPServer(("127.0.0.1", port), NovelAppHandler)
    print(f"寻书斋已启动: http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
        server.server_close()


if __name__ == "__main__":
    main()
