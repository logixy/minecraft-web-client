#!/usr/bin/env python3
"""Generate a pinned client bundle with instance-bound hotbar effect cleanup."""
import hashlib
import sys
from pathlib import Path


ORIGINAL_NAME = "index.434095cb.js"
ORIGINAL_SHA256 = "267234d10769fe53bc2f40860f0dd725690d681a33f530a39a5d0144094a33c3"
GAME_EFFECT = 'function(){var onGame=function(){return s(bot.game.gameMode)};return bot.on("game",onGame),function(){bot.off("game",onGame)}}'
HELD_EFFECT = 'function(){var e=new AbortController,heldItemChanged=function(){if(!(null==(e=bot.inventory.slots)?void 0:e[bot.quickBarSlot+36]))return void r("");var e,t,n=bot.inventory.slots[bot.quickBarSlot+36],a=n.nbt?JSON.stringify(n.nbt):"";r("".concat(n.name,"_split_").concat(n.type,"_split_").concat(n.metadata,"_split_").concat(a,"_split_").concat(JSON.stringify(null!=(t=n.components)?t:[])))};heldItemChanged(),bot.on("heldItemChanged",heldItemChanged),document.addEventListener("wheel",function(e){if((0,g.Ee)()){e.preventDefault();var t=((bot.quickBarSlot+Math.sign(e.deltaY))%9+9)%9;t!==bot.quickBarSlot&&bot.setQuickBarSlot(t)}},{passive:!1,signal:e.signal}),document.addEventListener("keydown",function(e){if((0,g.Ee)()){var t,n,r=+(null!=(n=null==(t=/Digit(\\d)/.exec(e.code))?void 0:t[1])?n:-1);if(!(r<1)&&!(r>9)){var a=r-1;a!==bot.quickBarSlot&&bot.setQuickBarSlot(a)}}},{passive:!1,signal:e.signal});var refresh=function(){(0,y.g4)(),l(function(e){return e+1})};return appViewer.resourcesManager.on("assetsTexturesUpdated",refresh),appViewer.resourcesManager.on("assetsInventoryReady",refresh),function(){e.abort(),bot.off("heldItemChanged",heldItemChanged),appViewer.resourcesManager.off("assetsTexturesUpdated",refresh),appViewer.resourcesManager.off("assetsInventoryReady",refresh)}}'


def bind_instance(effect):
    # Only the two exact, validated effect bodies below are transformed.
    return effect.replace(
        "function(){",
        "function(){var logixyBot=globalThis.bot;if(!logixyBot)return;",
        1,
    ).replace("bot.", "logixyBot.")


PATCHES = tuple((effect, bind_instance(effect)) for effect in (GAME_EFFECT, HELD_EFFECT))


def transform(source):
    """Apply both exact effects once; reject unknown, duplicate or mixed layouts."""
    counts = tuple((source.count(old), source.count(new)) for old, new in PATCHES)
    if counts == ((0, 1), (0, 1)):
        return source
    if counts != ((1, 0), (1, 0)):
        raise ValueError("Unexpected hotbar effect patterns; refusing to patch")
    for old, new in PATCHES:
        source = source.replace(old, new, 1)
    return source


def generate(root):
    scripts = Path(root) / "static" / "js"
    original = scripts / ORIGINAL_NAME
    raw = original.read_bytes()
    if hashlib.sha256(raw).hexdigest() != ORIGINAL_SHA256:
        raise ValueError("Unexpected original client SHA-256; refusing to patch")
    output = transform(raw.decode("utf-8")).encode("utf-8")
    fingerprint = hashlib.sha256(output).hexdigest()[:12]
    name = f"index.logixy-ui-{fingerprint}.js"
    target = scripts / name
    if target.exists():
        if target.read_bytes() != output:
            raise ValueError("Generated client path contains unexpected contents")
    else:
        target.write_bytes(output)
    return f"./static/js/{name}"


def main():
    if len(sys.argv) != 2:
        raise ValueError("Usage: patch-client-ui.py CLIENT_ROOT")
    print(generate(sys.argv[1]))


if __name__ == "__main__":
    try:
        main()
    except (OSError, UnicodeError, ValueError) as error:
        print(f"patch-client-ui: {error}", file=sys.stderr)
        sys.exit(1)
