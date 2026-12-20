"""Use the renderer's native passenger anchors and equipment lifecycle in both backends."""
from hashlib import sha256
from pathlib import Path
import runpy


def replace(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Unexpected rider hook: ' + old)
    return source.replace(old, new)


def emit(root, prefix, source):
    data = source.encode()
    name = prefix + sha256(data).hexdigest()[:12] + '.js'
    (root/name).write_bytes(data)
    return name


def generate(root, shared):
    source = (root/shared).read_text()
    raw = (root/'threeWorker.js').read_bytes()
    if sha256(raw).hexdigest() != '04b620a3ba56be529e5d4db8fe02b4a4007dc915b7018ecc0e696b27f29eeb92':
        raise ValueError('Unrecognized Three worker')
    worker = raw.decode()

    # Player seats include a -0.6 player-model adjustment. Mob meshes are
    # rooted at their feet; Paper seats villagers at zero and other mobs at 3/16.
    seat = '''function logixyMobSeat(pos,rider){
        const name=rider.realName??rider.originalEntity.name;
        const height=name==="villager"||name==="wandering_trader"?0:0.1875;
        return {x:pos.x,y:pos.y+height,z:pos.z};
    }'''
    source = replace(source, 'function updateVehiclePassengerPositions(m){',
                     seat + 'function updateVehiclePassengerPositions(m){')
    source = replace(source, 'if(!(!(null==eI?void 0:eI.playerObject)||eI===m.localPlayer',
                     'if(eI&&(eI.playerObject||el==="minecart")&&!(eI===m.localPlayer')
    source = replace(source, 'var ek="minecart"===el?', 'var ek=!eI.playerObject?logixyMobSeat(ec,eI):"minecart"===el?')
    worker = replace(worker, 'function kAe(r){let e=new Set;', seat + 'function kAe(r){let e=new Set;')
    worker = replace(worker, 'if(!p?.playerObject||p===r.localPlayer&&mAe(a))continue;let v=a==="minecart"?',
                     'if(!p||(!p.playerObject&&a!=="minecart")||p===r.localPlayer&&mAe(a))continue;'
                     'let v=!p.playerObject?logixyMobSeat(l,p):a==="minecart"?')

    # The generic tool pose leaves the bow flat. Align the grip with the
    # skeleton's item bone, with the string facing the archer.
    bow = '''function logixyBow(root,item,holder,mesh){
        if(item?.name!=="bow"||!["skeleton","stray","bogged","wither_skeleton","parched"].includes(root.realName??root.originalEntity?.name))return;
        holder.rotation.z=0;
        holder.position.z=6.5;
        mesh.rotation.z=-3*Math.PI/4;
    }'''
    source = replace(source, 'm.addItemModel=function(m,x,C){',
                     'm.addItemModel=function(m,x,C){const held=C,mRoot=m;'+bow)
    source = replace(source, 'C.add(Q),C.name=O,m.add(C),eu=!0',
                     'S||el.isBlock||logixyBow(mRoot,held,C,Q),C.add(Q),C.name=O,m.add(C),eu=!0')
    worker = replace(worker, 'addItemModel(e,t,n,i=!1){let s=', 'addItemModel(e,t,n,i=!1){'+bow+'let s=')
    worker = replace(worker, 'v.add(y),v.name=o,p.add(v),g=!0',
                     'i||m.isBlock||logixyBow(e,n,v,y),v.add(y),v.name=o,p.add(v),g=!0')
    source, worker = runpy.run_path(str(Path(__file__).with_name('patch-client-appearance.py')))['render'](source, worker)
    path = emit(root, 'threeWorker.logixy-riders-', worker)
    source = replace(source, 'new Worker("threeWorker.js")', f'new Worker("{path}")')
    return emit(root, './static/js/918.logixy-riders-', source)
