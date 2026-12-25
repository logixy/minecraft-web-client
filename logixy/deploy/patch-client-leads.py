"""Protocol 775 leash links and the shared equine OBJ rig."""
from hashlib import sha256
from pathlib import Path
import re


def once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Unexpected lead renderer anchor: '+old)
    return source.replace(old, new)


def render(source, worker):
    code = Path(__file__).with_name('leads.js').read_text()
    if worker:
        code = code.replace('FX.', 'logixyFX.')
        source = once(source, 'const logixyFX={Group:gt,',
                      'const logixyFX={Mesh:He,BufferGeometry:ft,Float32BufferAttribute:Xe,'
                      'MeshBasicMaterial:lt,Group:gt,')
        anchor, args = 'if(e.name==="sheep")logixyFleece(i,e,this);', 'i,o,e,Md'
    else:
        anchor, args = 'if(m.name==="sheep")logixyFleece(O,m,this);', 'O,ec,m,e2.qb'
        # Both legacy listeners interpret attach_entity as riding. In 775 only
        # set_passengers carries rides; a link may coexist with a passenger.
        event = 'm._client.on("attach_entity",x=>{'
        source = once(source, event+'let C=fetchEntity(x.entityId);',
                      event+'''if(m.version==="26.1"){
            const animal=fetchEntity(x.entityId);
            animal.logixyLead=x.vehicleId<=0?null:{id:x.vehicleId,local:x.vehicleId===m.entity.id};
            m.emit("entityUpdate",animal);
            return;
        }let C=fetchEntity(x.entityId);''')
        source = once(source, event+'let C=fetchEntity(x.entityId),S=',
                      event+'if(m.version==="26.1")return;let C=fetchEntity(x.entityId),S=')
        # The packet is anchored at the fence base. Pick the visible knot
        # before the narrower post, respecting intervening blocks and reach.
        source = once(source, 'if(x.name==="painting"){', '''if(x.name==="leash_knot"){
            const hit=Q.intersect([[-.1875,.5,-.1875,.1875,1,.1875]],x.position);
            if(hit&&hit.pos.minus(Q.pos).dot(O)>=0){
                const distance=hit.pos.distanceTo(Q.pos);
                if(distance<artDistance){art=x;artDistance=distance}
            }
            continue;
        }
        if(x.name==="painting"){''')
        source = once(source, 'B=[[-S,0,-S,S,C.height,S]],en=$.intersect(B,C.position)',
                      'B=C.name==="leash_knot"?[[-S,.5,-S,S,1,S]]:[[-S,0,-S,S,C.height,S]],en=$.intersect(B,C.position)')
        # A knot vanishes immediately on pickup. Do not pass the held button
        # through to the now exposed fence on the next physics tick.
        source = once(source, 'entity:B}=this.getCursorState();this.itemBeingUsed',
                      'entity:B}=this.getCursorState();if(!this.buttons[2])this.logixyKnotHeld=false;'
                      'else if(!this.lastButtons[2])this.logixyKnotHeld=B?.name==="leash_knot";'
                      'this.itemBeingUsed')
        source = once(source, 'this.buttons[2]&&(this.rightClickDelay>=4',
                      'this.buttons[2]&&!this.logixyKnotHeld&&(this.rightClickDelay>=4')
    for skin in ('donkey', 'mule', 'horse_zombie', 'horse_skeleton'):
        suffix = '/entity/horse/'+skin+'.png'
        old = '`textures/${e}'+suffix+'`' if worker else '"textures/".concat(m,"'+suffix+'")'
        source = once(source, old, '"/webplay/client/textures'+suffix+'"')
    source = once(source, anchor, anchor+'logixyTack('+args+');')
    marker = 'function logixyEffects(root,world){'
    return once(source, marker, code+'\n'+marker+'if(root.userData.logixyRope)logixyRopeFrame(root,world);')


def generate(root, name):
    def read(path):
        data = (root/path).read_bytes()
        if sha256(data).hexdigest()[:12] != path[-15:-3]:
            raise ValueError('Unexpected renderer checksum: '+path)
        return data.decode()

    def write(prefix, text):
        data = text.encode()
        path = prefix+'.logixy-leads-'+sha256(data).hexdigest()[:12]+'.js'
        (root/path).write_bytes(data)
        return path

    source = render(read(name), False)
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-sheep-[a-f0-9]+\.js)"\)', source)
    target = write('threeWorker', render(read(worker), True))
    return write('./static/js/918', once(source, worker, target))
