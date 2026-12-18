#!/usr/bin/env python3
import argparse
import json
import os
import re
import sys
import threading
import time
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

SKILL_DIR = Path(__file__).resolve().parent
WRITE_LOCK = threading.Lock()
PHOTO_PATH = re.compile(r"/photos/([\w-]+\.jpg)")
BOARD_PATH = re.compile(r"/whiteboards/([\w-]+(?:\.seed)?\.excalidraw)")
SKILL_SCRIPTS = {"/whiteboard.js"}
KIT_FILES = {"/diagrams.js": "text/javascript; charset=utf-8", "/diagrams.css": "text/css; charset=utf-8"}
FONT_PATH = re.compile(r"/fonts/([\w-]+\.woff2)")
MAX_BOARD_BYTES = 5_000_000
BOARDS = {"stickies", "columns", "risks"}
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


def find_diagram_kit():
    """The diagram-kit skill draws the slides' diagrams and must be installed beside this one.

    Prefers $DIAGRAM_KIT_DIR, then the kit next to this skill's real folder (same checkout, so the
    versions match), then next to the folder it was loaded through, then the usual skill folders.
    """
    home = Path.home()
    tries = [os.environ.get("DIAGRAM_KIT_DIR"), SKILL_DIR.parent / "diagram-kit", Path(__file__).absolute().parent.parent / "diagram-kit",
             home / ".claude/skills/diagram-kit", home / ".agents/skills/diagram-kit"]
    for t in filter(None, tries):
        if (Path(t) / "scripts/diagrams.js").is_file():
            return Path(t) / "scripts"
    sys.exit("prebuild needs the diagram-kit skill, and it is not installed. Install diagram-kit from the same skills\n"
             "repository as prebuild (it sits beside it in skills/), or set DIAGRAM_KIT_DIR to its folder. Looked in:\n  "
             + "\n  ".join(str(t) for t in tries if t))


def build_handler(session, port, kit):
    hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
    origins = {f"http://{host}" for host in hosts}

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(session), **kwargs)

        def refused(self, writing=False):
            # Loopback binding alone doesn't stop DNS rebinding or a foreign page posting here.
            origin = self.headers.get("Origin")
            if self.headers.get("Host") not in hosts or (writing and origin is not None and origin not in origins):
                self.reply(403)
                return True
            return False

        def do_HEAD(self):
            if self.refused():
                return
            super().do_HEAD()

        def do_GET(self):
            if self.refused():
                return
            self.path = urlsplit(self.path).path
            if self.path in ("/", "/index.html"):
                return self.reply(200, "text/html; charset=utf-8", (SKILL_DIR / "presenter.html").read_bytes())
            if self.path in KIT_FILES:
                return self.reply(200, KIT_FILES[self.path], (kit / self.path[1:]).read_bytes())
            if self.path in SKILL_SCRIPTS:
                return self.reply(200, "text/javascript; charset=utf-8", (SKILL_DIR / self.path[1:]).read_bytes())
            font = FONT_PATH.fullmatch(self.path)
            if font and (SKILL_DIR / "fonts" / font.group(1)).is_file():
                return self.reply(200, "font/woff2", (SKILL_DIR / "fonts" / font.group(1)).read_bytes())
            if self.path == "/board.json" and not (session / "board.json").exists():
                return self.reply(200, "application/json", b"{}")
            super().do_GET()

        def do_PUT(self):
            if self.refused(writing=True):
                return
            if self.path != "/board.json":
                return self.reply(404)
            body = self.body()
            try:
                incoming = json.loads(body)
            except ValueError:
                return self.reply(400)
            with WRITE_LOCK:
                current = session / "board.json"
                if current.exists():
                    stored_rev = json.loads(current.read_bytes() or b"{}").get("rev", 0)
                    # A slower, older save must never overwrite a newer one.
                    if incoming.get("rev", 0) <= stored_rev:
                        return self.reply(409)
                current.write_bytes(body)
            self.reply(204)

        def do_POST(self):
            if self.refused(writing=True):
                return
            board = BOARD_PATH.fullmatch(self.path)
            if board:
                body = self.body()
                if len(body) > MAX_BOARD_BYTES:
                    return self.reply(413)
                try:
                    json.loads(body)
                except ValueError:
                    return self.reply(400)
                (session / "whiteboards" / board.group(1)).write_bytes(body)
                return self.reply(204)
            match = PHOTO_PATH.fullmatch(self.path)
            if not match:
                return self.reply(404)
            (session / "photos" / match.group(1)).write_bytes(self.body())
            self.reply(204)

        def body(self):
            return self.rfile.read(int(self.headers.get("Content-Length", 0)))

        def reply(self, code, content_type=None, payload=b""):
            self.send_response(code)
            if content_type:
                self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, *args):
            pass

    return Handler


def wait_for_done(session, stage):
    """Blocks until someone presses I'm done for this stage, so Claude can wait in the background."""
    board_path = session / "board.json"
    while True:
        try:
            board = json.loads(board_path.read_bytes())
            done = board.get("done", {}).get(stage)
            # After a polish the old flag lingers until the page reloads the deck, so only feedback on the current deck counts.
            if done and stage == "feedback":
                sent = datetime.fromisoformat(done.replace("Z", "+00:00")).timestamp()
                done = done if sent > (session / "deck.json").stat().st_mtime else None
        except (OSError, ValueError, AttributeError):
            done = None
        if done:
            print(f"{stage} pass done at {done}" + (f" ({board.get('review')})" if stage == "feedback" else ""), flush=True)
            return
        time.sleep(2)


def deck_problems(deck):
    """What in deck.json the presenter would show wrong or drop without a word."""
    problems = []
    issue = deck.get("issue") or {}
    if not (issue.get("id") and issue.get("title")):
        problems.append("issue needs an id and a title")
    slides = deck.get("slides")
    if not isinstance(slides, list) or not slides:
        return problems + ["slides must be a non-empty list"]
    seen = set()
    for n, slide in enumerate(slides, 1):
        sid = slide.get("id")
        where = f"slide {n} ({sid or 'no id'})"
        if not isinstance(sid, str) or not SLUG.fullmatch(sid):
            problems.append(f"{where}: id must be a kebab-case slug")
        elif sid in seen:
            problems.append(f"{where}: id is used twice, so both slides would share one board")
        seen.add(sid)
        if (sid == "picture") != (n == 1):
            problems.append(f"{where}: the first slide, and only that one, has the id picture")
        for key in ("topic", "question"):
            if not str(slide.get(key) or "").strip():
                problems.append(f"{where}: needs a {key}")
        if sid == "picture" and not slide.get("diagram"):
            problems.append(f"{where}: picture needs a diagram")
        if sid != "picture" and not str((slide.get("why") or {}).get("text") or "").strip():
            problems.append(f"{where}: needs a why with text (no gap, no slide)")
        board = slide.get("board", "stickies")
        if board not in BOARDS:
            problems.append(f"{where}: board must be one of {', '.join(sorted(BOARDS))}")
        columns = slide.get("columns", ["In", "Out"]) if board == "columns" else []
        if not isinstance(columns, list) or not all(isinstance(c, str) and c for c in columns):
            problems.append(f"{where}: columns must be a list of names")
            columns = []
        if slide.get("tones") is not None and len(slide["tones"]) != len(columns):
            problems.append(f"{where}: tones needs one entry per column")
        # A note whose col matches no list on the board is saved but never shown.
        allowed = [*columns, "General"] if board == "columns" else [None]
        for key in ("notes", "seed"):
            for note in slide.get(key) or []:
                if not str(note.get("text") or "").strip():
                    problems.append(f"{where}: a {key} entry has no text")
                if note.get("col") not in allowed:
                    problems.append(f"{where}: {key} entry {note.get('text', '')[:30]!r} has col {note.get('col')!r}; use one of {allowed}")
        choice_ids = set()
        for choice in slide.get("choices") or []:
            cid = choice.get("id")
            if not cid or cid in choice_ids:
                problems.append(f"{where}: each choice set needs its own id")
            choice_ids.add(cid)
            options = choice.get("options")
            if not isinstance(options, list) or len(options) < 2 or len(set(options)) != len(options):
                problems.append(f"{where}: choice {cid!r} needs two or more different options")
    return problems


def check_deck(session):
    try:
        deck = json.loads((session / "deck.json").read_bytes())
    except (OSError, ValueError) as error:
        sys.exit(f"deck.json can't be read: {error}")
    problems = deck_problems(deck)
    if problems:
        sys.exit("deck.json has problems:\n  " + "\n  ".join(problems))
    print(f"deck.json OK: {len(deck['slides'])} slides")


def main():
    parser = argparse.ArgumentParser(description="Serve a prebuild session: deck.json in, board.json and photos/ out.")
    parser.add_argument("session_dir")
    parser.add_argument("--port", type=int, default=8765)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--wait", choices=["feedback", "owner", "live"], help="don't serve; exit once that pass is handed back")
    mode.add_argument("--check", action="store_true", help="don't serve; check deck.json and exit non-zero on problems")
    args = parser.parse_args()

    if args.check:
        return check_deck(Path(args.session_dir).expanduser().resolve())
    if args.wait:
        return wait_for_done(Path(args.session_dir).expanduser().resolve(), args.wait)

    kit = find_diagram_kit()
    session = Path(args.session_dir).expanduser().resolve()
    (session / "photos").mkdir(parents=True, exist_ok=True)
    (session / "whiteboards").mkdir(exist_ok=True)
    print(f"http://localhost:{args.port}/  ({session})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", args.port), build_handler(session, args.port, kit)).serve_forever()


if __name__ == "__main__":
    main()
