"""Use the terrain's horizontal fog radius for Three.js world materials."""
from hashlib import sha256
import re


def radial(source, copies):
    # Back-rotate the view-space vertex (w=0 excludes translation). This also
    # works for skinned models, equipment and camera-facing sprites.
    prefix = r'(#ifdef USE_FOG\s+varying float vFogDepth;)(\s+#endif)'
    source, count = re.subn(prefix, r'\1 uniform float fogNear;\2', source)
    old = 'vFogDepth = - mvPosition.z;'
    if count != copies or source.count(old) != copies:
        raise ValueError('Unexpected Three.js fog vertex chunks')
    return source.replace(old, 'vFogDepth = fogNear > 0.0 ? '
                          'length((vec4(mvPosition.xyz,0.0)*viewMatrix).xz) : -mvPosition.z;')


def generate(root, name):
    def read(path):
        data = (root/path).read_bytes()
        if sha256(data).hexdigest()[:12] != path[-15:-3]:
            raise ValueError('Unexpected horizon checksum: '+path)
        return data.decode()

    source = radial(read(name), 1)
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-horizon-[a-f0-9]+\.js)"\)', source)
    data = radial(read(worker), 2).encode()
    target = 'threeWorker.logixy-mist-'+sha256(data).hexdigest()[:12]+'.js'
    (root/target).write_bytes(data)
    data = source.replace(worker, target).encode()
    path = './static/js/918.logixy-mist-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
