"""Hide the edge of Classic's streamed terrain, including at the sides of the viewport."""
from hashlib import sha256
import re


def horizon(source, worker):
    # Classic's gateway forwards at most 4; Paper sends two extra rings on axes.
    # Use a stable radius rather than chasing individual late or missing chunks.
    distance = 'n' if worker else 'Q'
    void_color = ('o.x*.2+.04,o.y*.2+.04,o.z*.6+.1' if worker else
                  '.2*et.x+.04,.2*et.y+.04,.6*et.z+.1')
    for old, new, count in [
        ('this.applyFog(this.tempColor.setRGB(',
         f'{distance}=Math.max(16,Math.min(96,{distance}));this.applyFog(this.tempColor.setRGB(', 1),
        (f',.0025,{distance}*this.distanceFactor)', f',.55*{distance},{distance})', 1),
        ('this.voidMesh.material.color.setRGB('+void_color+')',
         'this.voidMesh.material.color.copy(this.fog.color)', 1),
        # Camera-relative terrain coordinates are independent of yaw/pitch.
        # The underwater pass uses near=0 and keeps its original depth.
        ('out float vFogDepth;', 'out float vFogDepth; uniform float fogNear;', 3),
        ('vFogDepth = -mvPosition.z;',
         'vFogDepth = fogNear > 0.0 ? length(relativePos.xz) : -mvPosition.z;', 3),
    ]:
        if source.count(old) != count:
            raise ValueError('Unexpected horizon hook: '+old)
        source = source.replace(old, new)
    return source


def generate(root, name):
    def read(path):
        data = (root/path).read_bytes()
        if sha256(data).hexdigest()[:12] != path[-15:-3]:
            raise ValueError('Unexpected renderer checksum: '+path)
        return data.decode()

    source = horizon(read(name), False)
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-raiders-[a-f0-9]+\.js)"\)', source)
    data = horizon(read(worker), True).encode()
    target = 'threeWorker.logixy-horizon-'+sha256(data).hexdigest()[:12]+'.js'
    (root/target).write_bytes(data)
    data = source.replace(worker, target).encode()
    path = './static/js/918.logixy-horizon-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
