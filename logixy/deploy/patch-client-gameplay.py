#!/usr/bin/env python3
"""Generate the pinned UI/gameplay bundle; never modify upstream client files."""
import hashlib
import runpy
import sys
from pathlib import Path


UI = runpy.run_path(str(Path(__file__).with_name("patch-client-ui.py")))
ORIGINAL_NAME = UI["ORIGINAL_NAME"]
ORIGINAL_SHA256 = UI["ORIGINAL_SHA256"]
HEIGHT = 'var updateSneakingOrFlying=function(){t.updateMovementState(),t.reactive.sneaking=bot.controlState.sneak,t.reactive.flying=u.rl.isFlying,t.reactive.eyeHeight=bot.controlState.sneak&&!u.rl.isFlying?1.27:1.62}'
MOVE = 'y=function(){var e,t,n=arguments.length>0&&void 0!==arguments[0]&&arguments[0];appViewer.lastCamUpdate=Date.now(),null==(e=appViewer.backend)||e.updateCamera(O.entity.position,O.entity.yaw,O.entity.pitch,{movementMode:(0,ex.c)(O),instant:n}),null==(t=appViewer.worldView)||t.updatePosition(O.entity.position)}'
WATCH = 'function(){var e;null==(e=appViewer.backend)||e.updateCamera(bot.entity.position,bot.entity.yaw,bot.entity.pitch,{movementMode:(0,p.c)(bot)})}'
MOUSE = 'var moveCameraRawHandler=function(e){var t,n,r=e.x,a=e.y,o=.5*Math.PI,i=-.5*Math.PI;if(appViewer.lastCamUpdate=Date.now(),null==(t=bot)?void 0:t.entity){var s=bot.entity.pitch-a,c=resolveBoatPassengerLookYaw(bot.entity.yaw-r);bot.look(c,Math.max(i,Math.min(o,s)),!0),null==(n=appViewer.backend)||n.updateCamera(null,c,s)}}'


def view(bot):
    return f"globalThis.LogixySleep?globalThis.LogixySleep.sleepingView({bot}):null"


def angle(key, fallback):
    return f"logixySleepingView&&Number.isFinite(logixySleepingView.{key})?logixySleepingView.{key}:{fallback}"


native_height = "bot.controlState.sneak&&!u.rl.isFlying?1.27:1.62"
CAMERA_PATCHES = (
    (HEIGHT, HEIGHT.replace(
        "t.reactive.eyeHeight=" + native_height,
        "t.reactive.eyeHeight=globalThis.LogixySleep?"
        f"globalThis.LogixySleep.eyeHeight(bot,{native_height}):{native_height}",
    )),
    (MOVE, MOVE.replace(
        "var e,t,n=", f"var e,t,logixySleepingView={view('O')},n=",
    ).replace(
        "O.entity.yaw,O.entity.pitch,",
        f"{angle('yaw', 'O.entity.yaw')},{angle('pitch', 'O.entity.pitch')},",
    )),
    (WATCH, WATCH.replace(
        "var e;", f"var e,logixySleepingView={view('bot')};",
    ).replace(
        "bot.entity.yaw,bot.entity.pitch,",
        f"{angle('yaw', 'bot.entity.yaw')},{angle('pitch', 'bot.entity.pitch')},",
    )),
    (MOUSE, MOUSE.replace(
        ',null==(n=appViewer.backend)',
        f";var logixySleepingView={view('bot')};null==(n=appViewer.backend)",
    ).replace(
        "n.updateCamera(null,c,s)",
        f"n.updateCamera(null,{angle('yaw', 'c')},{angle('pitch', 's')})",
    )),
)
PATCHES = UI["PATCHES"] + CAMERA_PATCHES


def transform(source):
    """Accept only a complete original or complete transformed layout."""
    counts = tuple((source.count(old), source.count(new)) for old, new in PATCHES)
    if counts == ((0, 1),) * len(PATCHES):
        return source
    if counts != ((1, 0),) * len(PATCHES):
        raise ValueError("Unexpected gameplay patch patterns; refusing to patch")
    # Reuse the existing hotbar transform instead of duplicating its behavior.
    source = UI["transform"](source)
    for old, new in CAMERA_PATCHES:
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
        with target.open("xb") as stream:
            stream.write(output)
    return f"./static/js/{name}"


def main():
    if len(sys.argv) != 2:
        raise ValueError("Usage: patch-client-gameplay.py CLIENT_ROOT")
    print(generate(sys.argv[1]))


if __name__ == "__main__":
    try:
        main()
    except (OSError, UnicodeError, ValueError) as error:
        print(f"patch-client-gameplay: {error}", file=sys.stderr)
        sys.exit(1)
