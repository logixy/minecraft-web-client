"""Bind only the bed modal and sleeping camera to the pinned client's events."""
from pathlib import Path
from hashlib import sha256
import sys

scripts = Path(sys.argv[1]) / 'static/js'
raw = (scripts / 'index.37cb0454.js').read_bytes()
if sha256(raw).hexdigest() != '7a31afa16936b2cd4618383288d343ebc384b6b62187889b13ef14a978d60094':
    raise ValueError('Unrecognized 26.1 main bundle')
source = raw.decode()
for old, new in [
    ('e.on("goingToSleep",function(){(0,o.K4)({reactType:"bed"})})',
     'globalThis.LogixyBed?.attach(e,appViewer,o.K4,o.VG)'),
    ('e.updateCamera(O.entity.position,', 'globalThis.LogixyBed?.render(O,appViewer)||e.updateCamera(O.entity.position,'),
    ('e.updateCamera(bot.entity.position,', 'globalThis.LogixyBed?.render(bot,appViewer)||e.updateCamera(bot.entity.position,'),
    ('var moveCameraRawHandler=function(e){', 'var moveCameraRawHandler=function(e){if(globalThis.LogixyBed?.sleeping(globalThis.bot))return;'),
]:
    if source.count(old) != 1:
        raise ValueError('Unexpected bed/camera hook: ' + old)
    source = source.replace(old, new)
data = source.encode()
name = 'index.logixy-bed-' + sha256(data).hexdigest()[:12] + '.js'
(scripts / name).write_bytes(data)
print('./static/js/' + name)
