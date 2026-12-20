"""Bind only the bed modal and sleeping camera to the pinned client's events."""
from pathlib import Path
from hashlib import sha256
import sys

scripts = Path(sys.argv[1]) / 'static/js'
raw = (scripts / 'index.434095cb.js').read_bytes()
if sha256(raw).hexdigest() != '267234d10769fe53bc2f40860f0dd725690d681a33f530a39a5d0144094a33c3':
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
