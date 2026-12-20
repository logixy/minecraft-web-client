#!/usr/bin/env python3
"""Only mouse event gates and held-item cursor rendering; no inventory adapter."""
import hashlib
import pathlib
import re
import sys

ORIGINAL_SHA256 = "c3defe6da01d642de265b767aac115202bf06f238328599e30dd8f61944b95de"
PATCHES = (
    ("function Slot(m){", "function logixyTouchMouse(m){var x=m&&(m.nativeEvent||m);return!!(x&&x.sourceCapabilities&&x.sourceCapabilities.firesTouchEvents)}function Slot(m){const logixyPress=(0,$.useRef)(null);", 1),
    # A chest can mount between the world interaction and its mouseup.
    # Require a matching down on this Slot, except for a native multi-slot drag.
    ("eF.current=!1;var x=2===m.button", "logixyPress.current=m.button,eF.current=!1;var x=2===m.button", 1),
    (",m.stopPropagation();var x=2===m.button",
     ";const pressed=logixyPress.current;logixyPress.current=null;"
     "if(pressed!==m.button&&!(ex&&eI.length>1))return;m.stopPropagation();var x=2===m.button", 1),
    ("function(m){if(!eU&&!ed){m.preventDefault()", "function(m){if(!logixyTouchMouse(m)&&!ed){m.preventDefault()", 2),
    ("function(m){eU||ed||(m.preventDefault(),eT()", "function(m){logixyTouchMouse(m)||ed||(m.preventDefault(),eT()", 1),
    ("function(m){!eU&&!ed&&!ey&&!eb&&(el||e_)", "function(m){!logixyTouchMouse(m)&&!ed&&!ey&&!eb&&(el||e_)", 1),
    ("function(m){!eU&&(eP(ea),eZ(!0),ex&&eS(ea))}", "function(m){!logixyTouchMouse(m)&&(eP(ea),eZ(!0),ex&&eS(ea))}", 1),
    ("function(){eU||(eP(null),eZ(!1))}", "function(m){logixyTouchMouse(m)||(eP(null),eZ(!1))}", 1),
)
CURSOR_HOOK = (
    'function logixyCursorTouch(){var m=(0,en.X)(),x=(0,Q.useState)(null),C=x[0],S=x[1];'
    '(0,Q.useEffect)(function(){var lastTouch=0;'
    'function pointer(e){if("touch"===e.pointerType){lastTouch=Date.now();S(!0)}'
    'else if("mouse"===e.pointerType||"pen"===e.pointerType){lastTouch=0;S(!1)}}'
    'function mouse(e){S(!!(e.sourceCapabilities&&e.sourceCapabilities.firesTouchEvents)||Date.now()-lastTouch<700)}'
    'function touch(){lastTouch=Date.now();S(!0)}'
    'document.addEventListener("pointerdown",pointer,!0);document.addEventListener("pointermove",pointer,!0);'
    'document.addEventListener("mousedown",mouse,!0);document.addEventListener("touchstart",touch,!0);'
    'return function(){document.removeEventListener("pointerdown",pointer,!0);document.removeEventListener("pointermove",pointer,!0);'
    'document.removeEventListener("mousedown",mouse,!0);document.removeEventListener("touchstart",touch,!0)}},[]);'
    'return null===C?m:C}'
)
CURSOR_PATCHES = (
    ("function CursorItem(){", CURSOR_HOOK + "function CursorItem(){", 1),
    ("es=(0,en.X)(),el=", "es=logixyCursorTouch(),el=", 1),
)

def patch_fragment(fragment, patches):
    if all(fragment.count(old) == count and new not in fragment for old, new, count in patches):
        for old, new, count in patches:
            fragment = fragment.replace(old, new)
        return fragment, False
    restored = fragment
    for old, new, count in reversed(patches):
        if restored.count(new) != count:
            raise ValueError("Partial or unknown mouse patch")
        restored = restored.replace(new, old)
    if any(restored.count(old) != count or new in restored for old, new, count in patches):
        raise ValueError("Unknown restored mouse module")
    return fragment, True

def transform(source):
    replacements = []
    for module, patches in [(68215, PATCHES), (32261, CURSOR_PATCHES)]:
        matches = list(re.finditer(str(module) + r":function\(.*?(?=},\d+:function\()", source, re.S))
        if len(matches) != 1:
            raise ValueError("Missing or duplicate pinned mouse module")
        match = matches[0]
        value, patched = patch_fragment(match.group(), patches)
        replacements.append((match.start(), match.end(), value, patched))
    if len({entry[3] for entry in replacements}) != 1:
        raise ValueError("Mixed mouse patch")
    for start, end, value, patched in sorted(replacements, reverse=True):
        source = source[:start] + value + source[end:]
    return source

def generate(root):
    scripts = pathlib.Path(root) / "static/js"
    original = scripts / "918.9c98ff18.js"
    raw = original.read_bytes()
    if hashlib.sha256(raw).hexdigest() != ORIGINAL_SHA256:
        raise ValueError("Unexpected upstream shared chunk")
    output = transform(raw.decode()).encode()
    target = scripts / ("918.logixy-mouse-" + hashlib.sha256(output).hexdigest()[:12] + ".js")
    if target.exists():
        if target.read_bytes() != output:
            raise ValueError("Generated mouse chunk collision")
    else:
        with target.open("xb") as stream:
            stream.write(output)
    return "./static/js/" + target.name

if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("Usage: patch-client-mouse.py CLIENT_ROOT")
        print(generate(sys.argv[1]))
    except (OSError, UnicodeError, ValueError) as error:
        print("patch-client-mouse:", error, file=sys.stderr)
        sys.exit(1)
