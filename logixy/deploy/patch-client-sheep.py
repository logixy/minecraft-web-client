"""Use the 26.1 sheep fleece byte for the existing wool layer."""
from hashlib import sha256
import re


FLEECE = """
const logixyFleeceColors=[
    0xffffff,0xf9801d,0xc74ebd,0x3ab3da,0xfed83d,0x80c71f,0xf38baa,0x474f52,
    0x9d9d97,0x169c9c,0x8932b8,0x3c44aa,0x835432,0x5e7c16,0xb02e26,0x1d1d21
];
function logixyFleece(root,entity,manager){
    const flags=entity.metadata?.[18]??root.userData.logixyFleece??0;
    root.userData.logixyFleece=flags;
    const wool=root.getObjectByName("geometry_wool");
    if(!wool)return;
    if(flags&16)wool.visible=false;
    const dye=flags&15,mat=wool.material;
    if(!mat?.color||mat.userData.logixyDye===dye)return;
    mat.userData.logixyDye=dye;
    mat.color.setHex(logixyFleeceColors[dye]);
    manager.invalidateEntityLight(root);
}
"""


def render(source, worker):
    marker = 'function logixyBurning(root,entity){'
    root, entity = ('i', 'e') if worker else ('O', 'm')
    # The native visibility pass resets all mesh children on every update.
    # Hide only the coat afterwards, leaving invisibility in control of the rest.
    update = 'a.baby?i.scale.set(.5,.5,.5)' if worker else 'eT.baby?O.scale.set(.5,.5,.5)'
    if source.count(marker) != 1 or source.count(update) != 1:
        raise ValueError('Unexpected sheep update hooks')
    return source.replace(marker, FLEECE+marker).replace(
        update, f'if({entity}.name==="sheep")logixyFleece({root},{entity},this);'+update)


def generate(root, name):
    def read(path):
        data = (root/path).read_bytes()
        if sha256(data).hexdigest()[:12] != path[-15:-3]:
            raise ValueError('Unexpected renderer checksum: '+path)
        return data.decode()

    source = render(read(name), False)
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-mist-[a-f0-9]+\.js)"\)', source)
    data = render(read(worker), True).encode()
    target = 'threeWorker.logixy-sheep-'+sha256(data).hexdigest()[:12]+'.js'
    (root/target).write_bytes(data)
    data = source.replace(worker, target).encode()
    path = './static/js/918.logixy-sheep-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
