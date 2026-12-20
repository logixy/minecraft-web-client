"""Reproduce the Logixy overlay on the official v3.3.0 self-host archive."""
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.request
import zipfile

base = Path(__file__).resolve().parent
out = base / "build"
out.mkdir(exist_ok=True)
archive = out / "self-host.zip"
if not Path(os.environ["MINECRAFT_CLIENT_JAR"]).is_file():
    sys.exit("Set MINECRAFT_CLIENT_JAR to the Classic client jar")
if not archive.exists():
    urllib.request.urlretrieve(
        "https://github.com/zardoy/minecraft-web-client/releases/download/v3.3.0/self-host.zip",
        archive)
if hashlib.sha256(archive.read_bytes()).hexdigest() != "e542fa850689cc54087f3e62118cb86bb06665deebb1c1162bd7fce5436150da":
    sys.exit("Invalid v3.3.0 archive")
client = out / "client"
if client.exists() or (out / "dist").exists():
    sys.exit("Move build/client and build/dist aside before rebuilding")
with zipfile.ZipFile(archive) as release:
    release.extractall(out)
    (out / "dist").rename(client)
for source_map in client.rglob("*.map"):
    source_map.unlink()
index = client / "index.html"
html = re.sub(r'<script defer src="https://cloud\.umami\.is/[^>]+></script>', '', index.read_text())
html = html.replace('href="manifest.json">', '''href="logixy.webmanifest">
<link rel="apple-touch-icon" href="favicon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Logixy Classic">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">''')
scripts = ""
for name in ("logixy-proto.js", "logixy-lock.js"):
    data = (base / "site" / name).read_bytes()
    (client / name).write_bytes(data)
    scripts += f'<script src="./{name}?v={hashlib.sha256(data).hexdigest()[:12]}"></script>'
index.write_text(html.replace("<head>", "<head>" + scripts, 1))
subprocess.run([sys.executable, base / "deploy/prepare-client.py", client], check=True)
