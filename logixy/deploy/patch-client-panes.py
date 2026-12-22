"""Use face lighting on models whose surfaces sit inside the block."""
from hashlib import sha256

# Full-cube AO samples the surrounding wall instead of the exposed face.
# Keep the sky/block light channels and directional shading in both meshers.
INSET = r'/(?:^|_)(?:glass_pane|door|trapdoor|bars|chain|fence|fence_gate|wall|stairs)$/'

def generate(root, name):
    source = (root/name).read_text()
    for worker, digest, count, key, anchor, replacement, flag, refs in [
        ('mesher', 'a570b5cb0aa3b3faa03c01e325fb33e381ef699d2fef11fa2d08680cf8bbaa56',
         1, 'R.ao??g.boundingBox!=="empty"', 'let{models:b}=g;',
         f'let{{models:b}}=g,logixyInset={INSET}.test(g.name);', 'logixyInset', 4),
        ('mesherWasm', '25e986946bf1116260ba859b70c22c4203162af1b28cc043d4c7f9c08ea7e61e',
         2, 'Le.ao??we.boundingBox!=="empty"', 'blockName:i,blockProps:c,models:u',
         f'blockName:i,blockProps:c,models:u,logixyInset:{INSET}.test(i)', 'we.logixyInset', 2)
    ]:
        old = worker + '.js'
        raw = (root/old).read_bytes()
        if sha256(raw).hexdigest() != digest or source.count('"'+old+'"') != refs:
            raise ValueError('Unexpected pane renderer: '+worker)
        text = raw.decode()
        if text.count(key) != count or text.count(anchor) != 1:
            raise ValueError('Unexpected lighting hooks: '+worker)
        text = text.replace(anchor, replacement)
        data = text.replace(key, f'({key})&&!{flag}').encode()
        new = worker+'.logixy-panes-'+sha256(data).hexdigest()[:12]+'.js'
        (root/new).write_bytes(data)
        source = source.replace('"'+old+'"', '"'+new+'"')
    data = source.encode()
    path = './static/js/918.logixy-panes-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
