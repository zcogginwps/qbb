#!/usr/bin/env python3
"""Local dev server. `python3 -m http.server` crashes in the Claude Code sandbox (a
PermissionError out of os.getcwd() during argparse setup), and it also caches, which means
debugging a stale file. This chdirs first and sends no-store on everything."""
import http.server, os, socketserver, sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765

class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()
    def log_message(self, fmt, *args):
        sys.stderr.write("%s\n" % (fmt % args))

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("", PORT), H) as httpd:
    print(f"serving {os.getcwd()} on http://localhost:{PORT}")
    httpd.serve_forever()
