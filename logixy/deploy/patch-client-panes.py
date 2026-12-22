"""Use face lighting instead of full-block corner occlusion on panes and doors."""
from hashlib import sha256

def generate(root, name):
    source = (root/name).read_text()
    for worker, digest, count, key, block, refs in [
        ('mesher', 'a570b5cb0aa3b3faa03c01e325fb33e381ef699d2fef11fa2d08680cf8bbaa56',
         1, 'R.ao??g.boundingBox!=="empty"', 'g.name', 4),
        ('mesherWasm', '25e986946bf1116260ba859b70c22c4203162af1b28cc043d4c7f9c08ea7e61e',
         2, 'Le.ao??we.boundingBox!=="empty"', 'we.blockName', 2)
    ]:
        old = worker + '.js'
        raw = (root/old).read_bytes()
        if sha256(raw).hexdigest() != digest or source.count('"'+old+'"') != refs:
            raise ValueError('Unexpected pane renderer: '+worker)
        text = raw.decode()
        if text.count(key) != count:
            raise ValueError('Unexpected lighting hooks: '+worker)
        data = text.replace(key, f'({key})&&!{block}?.endsWith("glass_pane")&&!{block}?.endsWith("_door")').encode()
        new = worker+'.logixy-panes-'+sha256(data).hexdigest()[:12]+'.js'
        (root/new).write_bytes(data)
        source = source.replace('"'+old+'"', '"'+new+'"')
    data = source.encode()
    path = './static/js/918.logixy-panes-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
