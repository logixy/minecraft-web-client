"""Use modern sprint commands and keep camera, model and physics in one pose."""
from hashlib import sha256
import re


POSE = '''
function logixySwim(root,active,pitch){
    if(!active&&!root.userData.logixySwimming)return;
    const model=root.children.find(c=>c.getObjectByName("skin"));
    if(!model)return;
    const data=root.userData;
    const skin=model.getObjectByName("skin");
    if(!active){
        model.rotation.x=0;model.position.set(0,0,0);
        for(const limb of ["rightArm","leftArm","rightLeg","leftLeg"]){
            const part=skin.getObjectByName(limb);
            if(part)part.rotation.x=0;
        }
        delete data.logixySwimming;
        return;
    }
    data.logixySwimming=true;
    const angle=Math.max(-1.3,Math.min(1.3,pitch||0));
    model.rotation.x=-Math.PI/2+angle;
    model.position.set(0,.32-.9*Math.sin(angle),.9*Math.cos(angle));
    const head=skin.getObjectByName("head");
    if(head)head.rotation.x=-Math.PI/2;
    const phase=performance.now()/175;
    for(const side of ["right","left"]){
        const arm=skin.getObjectByName(side+"Arm"),leg=skin.getObjectByName(side+"Leg");
        const sign=side==="left"?1:-1;
        if(arm)arm.rotation.x=Math.PI+sign*.22*Math.sin(phase);
        if(leg)leg.rotation.x=sign*.23*Math.sin(phase*1.6);
    }
}
'''


def once(text, anchor, replacement):
    if text.count(anchor) != 1:
        raise ValueError('Unexpected swimming anchor: '+anchor)
    return text.replace(anchor, replacement)


def render(text, worker):
    marker = 'function logixyEffects(root,world){'
    text = once(text, marker, POSE+marker)
    root, pitch, mounted = ('e', 't', 'n') if worker else ('C', 'S', 'B')
    anchor = 'this.syncArmorPositions(e)}resolvePassengerEntity(' if worker else 'this.syncArmorPositions(C)}},m.resolvePassengerEntity='
    return once(text, anchor, f'logixySwim({root},!{mounted}&&this.worldRenderer.playerStateReactive.eyeHeight===.4,{pitch}.pitch);'+anchor)


def generate(root, main, shared):
    def read(path):
        data = (root/path).read_bytes()
        if sha256(data).hexdigest()[:12] != path[-15:-3]:
            raise ValueError('Unexpected input checksum: '+path)
        return data.decode()

    def write(prefix, text):
        data = text.encode()
        path = prefix+'.logixy-swim-'+sha256(data).hexdigest()[:12]+'.js'
        (root/path).write_bytes(data)
        return path

    height = 'bot.controlState.sneak&&!u.rl.isFlying?1.27:1.62'
    ui = once(read(main), height, 'bot.entity?.logixyLow&&!bot.vehicle&&!u.rl.isFlying ? .4 : '+height)
    source = render(read(shared), False)
    # 775 carries sneak in player_input. Actions 3/4 are now horse jumps.
    source = once(source, 'tt.sneakState!==eL.sneak&&', 'm.version!=="26.1"&&tt.sneakState!==eL.sneak&&')
    source = once(source, ':"stop_sprinting":B?3:4', ':"stop_sprinting":m.version==="26.1"?(B?1:2):B?3:4')
    # Preserve the last simulated pose across ticks. Mineflayer exposes a
    # numeric pose, not the old {type:18,value} entry. Standing eye height
    # otherwise breaks the underwater check on entering one-block water.
    source = once(source, 'this.pose=(0,en.Z4)(m.entity),this.gameMode=',
                  'this.pose=m.entity.logixyLow&&!m.vehicle?en.Jf.SWIMMING:(0,en.Z4)(m.entity),this.gameMode=')
    source = once(source, 'm.entity.eyeHeight=this.eyeHeight,',
                  'm.entity.eyeHeight=this.eyeHeight,m.entity.logixyLow=this.pose===en.Jf.SWIMMING,')
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-orbs-[a-f0-9]+\.js)"\)', source)
    target = write('threeWorker', render(read(worker), True))
    return write('./static/js/index', ui), write('./static/js/918', once(source, worker, target))
