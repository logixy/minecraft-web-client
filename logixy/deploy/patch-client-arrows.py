"""Render server-spawned 26.1 arrows between sparse tracking updates."""
from hashlib import sha256
import re

FLIGHT = '''function logixyArrowUpdate(root,e){
    if(!e.position||!(e.name==="arrow"||e.name==="spectral_arrow"||e.name==="tipped_arrow"))return false;
    const p=e.position,v=e.velocity,old=root.userData.logixyArrow;
    const stuck=!!e.metadata?.[10];
    const moving=!stuck&&v&&Number.isFinite(v.x+v.y+v.z)&&Math.hypot(v.x,v.y,v.z)>.0001;
    // Paper follows spawn with a zero-delta sync at the launch point.
    // Neither that sync nor a metadata refresh should restart the flight.
    if(old&&!stuck&&old.x===p.x&&old.y===p.y&&old.z===p.z&&
        (!moving||(old.dx===v.x&&old.dy===v.y&&old.dz===v.z)))return true;
    const mesh=root.children.find(child=>child.name==="mesh");
    if(!mesh)return false;
    // The bundled OBJ points along +X. Keep the centre behind the tip,
    // rather than applying the old fixed vertical offset of -0.9 blocks.
    mesh.position.set(-.25,0,0);
    const flight=root.userData.logixyArrow={
        x:p.x,y:p.y,z:p.z,dx:moving?v.x:0,dy:moving?v.y:0,dz:moving?v.z:0,
        start:performance.now(),moving:!!moving,gravity:e.metadata?.[5]?0:.05,
        yaw:Math.PI/2-(e.yaw??Math.PI),pitch:-(e.pitch??0)
    };
    logixyArrowFrame(root,flight,flight.start);
    return true;
}
function logixyArrowFrame(root,f,now){
    // Closed form of pos += velocity; velocity *= .99; velocity.y -= .05.
    // Interpolate the fractional tick; never mutate the network baseline.
    const ticks=f.moving?Math.min(120,Math.max(0,(now-f.start)/50)):0;
    const n=Math.floor(ticks),part=ticks-n,drag=.99**n;
    const sum=(1-drag)/.01,travel=sum+part*drag;
    const drop=f.gravity*((n-sum)/.01+part*sum);
    root.position.set(f.x+f.dx*travel,f.y+f.dy*travel-drop,f.z+f.dz*travel);
    if(f.moving){
        f.yaw=Math.atan2(-f.dz,f.dx);
        f.pitch=Math.atan2(f.dy*drag-f.gravity*sum,Math.hypot(f.dx,f.dz)*drag);
    }
    root.rotation.set(0,f.yaw,f.pitch,"YXZ");
}'''

def once(source,old,new):
    if source.count(old)!=1:
        raise ValueError('Unexpected arrow hook: '+old)
    return source.replace(old,new)

def renderer(source,worker):
    # The public build lacks the production mob interpolation hook.
    anchor='function logixyMotion(' if 'function logixyMotion(' in source else 'function logixyBurning('
    source=once(source,anchor,FLIGHT+anchor)
    if worker:
        hook='updateEntityPosition(e,t,n,i=!1){let s=this.entities[e.id];if(!s)return;'
        root,entity,frame='s','e','!o&&t&&s.position'
    else:
        hook='m.updateEntityPosition=function(m,x,C){var S=arguments.length>3&&void 0!==arguments[3]&&arguments[3],B=this.entities[m.id];if(B){'
        root,entity,frame='B','m','!er&&x&&ei.position'
    source=once(source,hook,hook+f'if(logixyArrowUpdate({root},{entity}))return;')
    obj='s' if worker else 'ei'
    state=obj+'.userData.logixyArrow'
    return once(source,frame,f'{state}?.moving&&logixyArrowFrame({obj},{state},performance.now()),'+frame)

def generate(root,name):
    source=(root/name).read_text()
    # lpVec3 is already in blocks/tick. Other projectiles have their own
    # simulation paths, so limit the change to arrows.
    source=once(source,'x.velocity&&S.velocity.update(O.fromNotchVelocity(new B(x.velocity.x,x.velocity.y,x.velocity.z)))',
        'x.velocity&&S.velocity.update(["arrow","spectral_arrow","tipped_arrow"].includes(S.name)?x.velocity:O.fromNotchVelocity(new B(x.velocity.x,x.velocity.y,x.velocity.z)))')
    source=renderer(source,False)
    worker,=re.findall(r'new Worker\("(threeWorker\.logixy-sounds-[a-f0-9]+\.js)"\)',source)
    data=renderer((root/worker).read_text(),True).encode()
    target='threeWorker.logixy-arrows-'+sha256(data).hexdigest()[:12]+'.js'
    (root/target).write_bytes(data)
    data=source.replace(worker,target).encode()
    path='./static/js/918.logixy-arrows-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
