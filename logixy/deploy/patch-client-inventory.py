#!/usr/bin/env python3
"""Generate a pinned chunk variant; do not publish or modify upstream files.

The native Slot ignores ALL mouse handlers when any touch capability exists.
Gate synthetic touch-generated mouse events instead, preserving native touch UI.
At the exact end of native inventory initialization, install the optional
bootstrap with that plugin's pinned Item class (including empty inventories).
The caller must replace index.html's deferred 918 script URL with the generated
URL. The current pinned HTML loads this shared chunk directly before index.
"""
import hashlib
import re
import sys
from pathlib import Path

ORIGINAL_NAME = "918.9c98ff18.js"
ORIGINAL_SHA256 = "c3defe6da01d642de265b767aac115202bf06f238328599e30dd8f61944b95de"
PATCHES = (
    ("function Slot(m){",
     "function logixyTouchMouse(m){var x=m.nativeEvent||m;return!!(x.sourceCapabilities&&x.sourceCapabilities.firesTouchEvents)}function Slot(m){", 1),
    ("function(m){if(!eU&&!ed){m.preventDefault()",
     "function(m){if(!logixyTouchMouse(m)&&!ed){m.preventDefault()", 2),
    ("function(m){eU||ed||(m.preventDefault(),eT()",
     "function(m){logixyTouchMouse(m)||ed||(m.preventDefault(),eT()", 1),
    ("function(m){!eU&&!ed&&!ey&&!eb&&(el||e_)",
     "function(m){!logixyTouchMouse(m)&&!ed&&!ey&&!eb&&(el||e_)", 1),
    ("function(m){!eU&&(eP(ea),eZ(!0),ex&&eS(ea))}",
     "function(m){!logixyTouchMouse(m)&&(eP(ea),eZ(!0),ex&&eS(ea))}", 1),
    ("function(){eU||(eP(null),eZ(!1))}",
     "function(m){logixyTouchMouse(m)||(eP(null),eZ(!1))}", 1),
    ("!e8||null===eR||eU||ey||ew(",
     "!e8||null===eR||ey||ew(", 1),
    ("e8&&!eU&&es.Z.hovered", "e8&&es.Z.hovered", 1),
)
PLUGIN_PATCHES = (
    ("m.moveSlotItem=moveSlotItem,m.updateHeldItem=updateHeldItem}",
     'm.moveSlotItem=moveSlotItem,m.updateHeldItem=updateHeldItem;'
     'if("26.1"===m.version&&globalThis.LogixyInventory&&'
     '"function"==typeof globalThis.LogixyInventory.install)'
     'globalThis.LogixyInventory.install(m,{Item:eo})}', 1),
)


def patch_factory(fragment, patches):
    original = all(fragment.count(old) == count and new not in fragment
                   for old, new, count in patches)
    if original:
        for old, new, _ in patches:
            fragment = fragment.replace(old, new)
        return fragment, False
    restored = fragment
    for old, new, count in reversed(patches):
        if restored.count(new) != count:
            raise ValueError("Unexpected or partially patched inventory factory")
        restored = restored.replace(new, old)
    if not all(restored.count(old) == count and new not in restored
               for old, new, count in patches):
        raise ValueError("Unexpected patched inventory layout")
    return fragment, True


def transform(source):
    replacements = []
    for module, patches in ((68215, PATCHES), (69452, PLUGIN_PATCHES)):
        matches = list(re.finditer(
            str(module) + r":function\(.*?(?=},\d+:function\()", source, re.S))
        if len(matches) != 1:
            raise ValueError("Missing or duplicate pinned inventory factory")
        match = matches[0]
        value, patched = patch_factory(match.group(), patches)
        replacements.append((match.start(), match.end(), value, patched))
    if len({entry[3] for entry in replacements}) != 1:
        raise ValueError("Mixed inventory patch layout")
    for start, end, value, _ in sorted(replacements, reverse=True):
        source = source[:start] + value + source[end:]
    return source


def generate(root):
    scripts = Path(root) / "static" / "js"
    raw = (scripts / ORIGINAL_NAME).read_bytes()
    if hashlib.sha256(raw).hexdigest() != ORIGINAL_SHA256:
        raise ValueError("Unexpected original inventory chunk SHA-256")
    output = transform(raw.decode()).encode()
    name = "918.logixy-inventory-" + hashlib.sha256(output).hexdigest()[:12] + ".js"
    target = scripts / name
    if target.exists():
        if target.read_bytes() != output:
            raise ValueError("Unexpected generated chunk contents")
    else:
        with target.open("xb") as stream:
            stream.write(output)
    return "./static/js/" + name


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("Usage: patch-client-inventory.py CLIENT_ROOT")
        print(generate(sys.argv[1]))
    except (OSError, UnicodeError, ValueError) as error:
        print("patch-client-inventory:", error, file=sys.stderr)
        sys.exit(1)
