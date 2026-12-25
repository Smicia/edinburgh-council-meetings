"""Serves the built site at http://127.0.0.1:8790, or at another port: python3 testing/serve.py 8791. Python's own server drops files when a page asks for many at once."""
import functools, http.server, sys
from pathlib import Path


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 256


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


Server(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 8790), functools.partial(Handler, directory=str(Path(__file__).parent.parent / "site"))).serve_forever()
