"""Pinned 26.1 client: passenger motion and minecart hit testing."""
from hashlib import sha256
import re

ANIMALS = '["pig","strider","horse","donkey","mule","skeleton_horse","zombie_horse","camel","llama","trader_llama"]'

def patch(source, hooks):
    for old, new in hooks:
        if source.count(old) != 1:
            raise ValueError('Unexpected mount hook: ' + old)
        source = source.replace(old, new)
    return source

def main(source):
    return patch(source, [
        ('e.vehicle&&(0,a.B_)(e.vehicle.name)?"server-vehicle"',
         'e.vehicle&&((0,a.B_)(e.vehicle.name)||'+ANIMALS+'.includes(e.vehicle.name))?"server-vehicle"'),
        ('t.localVehicle===e&&((0,a.bp)(e.name)||',
         't.localVehicle===e&&('+ANIMALS+'.includes(e.name)||(0,a.bp)(e.name)||'),
        ('function shouldSnapCameraOnMount(e){return(0,r.bp)(e)',
         'function shouldSnapCameraOnMount(e){return '+ANIMALS+'.includes(e)||(0,r.bp)(e)'),
    ])

# The 26.1 saddle is equipment, not a legacy metadata flag. Never feed an
# uncontrolled animal's last server coordinates back to Paper as vehicle_move.
DRIVER = '''function logixyPigDriver(v){
    return v?.name==="pig"&&v.passengers?.[0]===m.entity&&v.equipment?.[7]?.name==="saddle"&&
        [m.heldItem,m.inventory.slots[45]].some(item=>item?.name==="carrot_on_a_stick");
}'''
CONTROL = DRIVER+'''function logixyAnimal(v){return ANIMALS.includes(v?.name)}
function logixySync(v){
    if(isRideableHorseEntity(v))syncEntityWithHorse();
    else syncEntityWithVehicle();
}
'''.replace('ANIMALS', ANIMALS)

# Use the existing collision engine for the locally driven pig. Keep the
# separate remote-entity simulation and relative packet baselines untouched.
PIG = '''const boosts=new WeakMap();
function ridePig(v){
    if(!m.blockAt(v.position))return;
    const yaw=m.entity.yaw;
    // Vanilla ridden input, with ground friction applied once per tick.
    // The generic entity engine integrates collisions but not mob input.
    const duration=v.metadata?.[18]??0;
    let boost=boosts.get(v);
    if(!boost||boost.duration!==duration){
        boost={duration,tick:0};boosts.set(v,boost);
    }
    const factor=duration>0&&boost.tick<duration?1+1.15*Math.sin(Math.PI*++boost.tick/duration):1;
    const speed=.25*.225*factor;
    v.yaw=yaw;v.pitch=m.entity.pitch*.5;
    const input=v.onGround?speed:.02;
    v.velocity.x-=Math.sin(yaw)*input;
    v.velocity.z-=Math.cos(yaw)*input;
    const state=O.CREATE_FROM_ENTITY(x,v);
    const ctx=B.FROM_ENTITY_STATE(x,state,resolveEntityType(v),C);
    Object.assign(ctx,C.overrides);
    x.simulate(ctx,m.physicsWorld);
    state.applyToEntity(v);
    m.emit("entityMoved",v);
}'''

# The renderer already anchors the passenger to the cart. Mouse targeting
# must follow that same seat, without rewriting the mob's network position.
SEAT = '''if(x.vehicle?.name==="minecart"&&x.type!=="player"&&x!==m.entity&&x.width&&x.height){
    const offset=x.name==="villager"||x.name==="wandering_trader"?0:.1875;
    const seat=x.vehicle.position.offset(0,offset,0),w=x.width/2;
    const hit=Q.intersect([[-w,0,-w,w,x.height,w]],seat);
    if(hit&&hit.pos.minus(Q.pos).dot(O)>=0){
        const distance=hit.pos.distanceTo(Q.pos);
        if(distance<artDistance&&(0,ei.isEntityAttackable)(C,x)){art=x;artDistance=distance}
    }
    continue;
}
'''

def shared(source):
    return patch(source, [
        # Relative moves echo our own vehicle packets. Apply only once; the
        # vehicle_move correction handler remains authoritative.
        ('function isLocallyControlledVehicle(m){return isControlledBoat(m)||isControlledHorse(m)}',
         DRIVER+'function isLocallyControlledVehicle(v){return m.vehicle===v&&logixyPigDriver(v)||isControlledBoat(v)||isControlledHorse(v)}'),
        ('eb="1.17.1",eA="1.17.1"', 'eb="1.17.1",eA="26.1"'),
        ('function isControlledHorse(x){return"1.17.1"===m.version', 'function isControlledHorse(x){return"26.1"===m.version'),
        ('&&"number"==typeof x.metadata?.[17]&&(4&x.metadata[17])!=0', '&&x.equipment?.[7]?.name==="saddle"'),
        ('function horseSaddleFlag(m){let x=m?.metadata?.[17];return"number"==typeof x&&(4&x)!=0}',
         'function horseSaddleFlag(m){return m?.equipment?.[7]?.name==="saddle"}'),
        ('this.saddled=HorseState.getSaddledFromMetadata(m)', 'this.saddled=m.equipment?.[7]?.name==="saddle"'),
        ('m["horse.jump_strength"]','m["generic.jump_strength"]'),
        ('"1.17.1"===m.version&&isControlledHorse(C)', 'isControlledHorse(C)'),
        ('actionId:5,jumpBoost:C.jumpBoost','actionId:"start_riding_jump",jumpBoost:C.jumpBoost'),
        ('let S=eL.left?1:eL.right?-1:0,B=+!!eL.forward-+!!eL.back;m.moveVehicle(S,B,eL.jump);let Q=x.position.x','let Q=x.position.x'),
        ('function syncEntityWithVehicle(){', CONTROL+'function syncEntityWithVehicle(){'),
        ('m.entityPhysics={contexts:$', PIG+'m.entityPhysics={ridePig,contexts:$'),
        ('function getVehiclePassengerFeetOffsetY(x){let C=isBoatEntity(x)',
         'function getVehiclePassengerFeetOffsetY(x){if(x.name==="pig")return .26875;let C=isBoatEntity(x)'),
        ('if(S&&!B&&($?syncEntityWithHorse():syncEntityWithVehicle()),',
         'if(S&&logixyPigDriver(m.vehicle))m.entityPhysics.ridePig(m.vehicle);'
         'if(S&&!B&&logixySync(m.vehicle),'),
        ('isHorsePhysicsVersion()&&isRideableHorseEntity(x)?syncEntityWithHorse():(isBoatEntity(x)||isRideableMinecartEntity(x))&&syncEntityWithVehicle()',
         '(logixyAnimal(x)||isBoatEntity(x)||isRideableMinecartEntity(x))&&logixySync(x)'),
        ('if(m.vehicle!==x||!isRideableMinecartEntity(x))return;let C=m.entity.position.clone();syncEntityWithVehicle()',
         'if(m.vehicle!==x||!(isRideableMinecartEntity(x)||logixyAnimal(x)))return;let C=m.entity.position.clone();logixySync(x)'),
        ('needsLegacyBoatPackets()||isRideableMinecartEntity(m.vehicle)',
         'needsLegacyBoatPackets()||isRideableMinecartEntity(m.vehicle)||logixyAnimal(m.vehicle)'),
        ('isRideableMinecartEntity(m.vehicle)?sendPacketSteerVehicle()',
         'isRideableMinecartEntity(m.vehicle)||logixyAnimal(m.vehicle)&&!logixyPigDriver(m.vehicle)?sendPacketSteerVehicle()'),
        ('if(x.name==="painting"){\n                 const target=globalThis.LogixyEntityFeatures',
         SEAT+'if(x.name==="painting"){\n                 const target=globalThis.LogixyEntityFeatures'),
    ])

def rod(source, worker=False):
    # 26.1 item/handheld_rod has the opposite Y rotation to item/handheld.
    # The renderer mirrors the completed right-hand transform for the left.
    if worker:
        group, item, angle, pos = 'n','e','At','1.13/16,3.2/16,1.13/16'
    else:
        group, item, angle, pos = 'ei','m','er.M8','1.13/16,.2,1.13/16'
    old = f'{group}.position.set({pos}),{group}.rotation.set(0,{angle}.degToRad(-90)'
    test = f'/^(?:minecraft:)?(?:carrot|warped_fungus)_on_a_stick$/.test({item}.name??{item}.fullItem?.name)'
    new = f'{test}?({group}.position.set(0,.1,.05),{group}.rotation.set(0,{angle}.degToRad(90),{angle}.degToRad(25),"XYZ")):({old},{angle}.degToRad(25),"XYZ"))'
    return patch(source, [(old+f',{angle}.degToRad(25),"XYZ")',new)])

def build(root, name):
    source = rod(shared((root/name).read_text()))
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-riders-[a-f0-9]+\.js)"\)',source)
    data = rod((root/worker).read_text(),True).encode()
    target = 'threeWorker.logixy-mounts-'+sha256(data).hexdigest()[:12]+'.js'
    return source.replace(worker,target).encode(),target,data

def generate(root, name):
    data, target, worker = build(root,name)
    (root/target).write_bytes(worker)
    path = './static/js/918.logixy-mounts-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
