#!/usr/bin/env python3
"""Use the project's existing verified Minecraft client textures; do not fetch arbitrary URLs."""
import json
import os
import pathlib
import sys
import zipfile

root = pathlib.Path(sys.argv[1]) / "features"
destination = root / "paintings"
destination.mkdir(parents=True, exist_ok=True)
manifest = {}
with zipfile.ZipFile(os.environ["MINECRAFT_CLIENT_JAR"]) as archive:
    for name in archive.namelist():
        prefix = "data/minecraft/painting_variant/"
        if not name.startswith(prefix) or not name.endswith(".json"):
            continue
        definition = json.loads(archive.read(name))
        key = pathlib.PurePosixPath(name).stem
        asset = definition["asset_id"]
        namespace, texture = asset.split(":", 1)
        if namespace != "minecraft" or "/" in texture or not texture.replace("_", "").isalnum():
            continue
        source = f"assets/minecraft/textures/painting/{texture}.png"
        (destination / f"{texture}.png").write_bytes(archive.read(source))
        manifest[key] = {"width": definition["width"], "height": definition["height"], "texture": texture}
    (destination / "back.png").write_bytes(archive.read("assets/minecraft/textures/painting/back.png"))
    (root / "fishing_hook.png").write_bytes(archive.read("assets/minecraft/textures/entity/fishing/fishing_hook.png"))
(root / "paintings.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(f"Extracted {len(manifest)} original painting textures and dimensions")
