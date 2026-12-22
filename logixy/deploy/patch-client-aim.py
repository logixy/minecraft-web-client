"""Pinned 26.1: animate skeleton bows from the server's item-use flag."""
from hashlib import sha256
import re

AIM = '''function logixyAimState(root,e){
    if(!["skeleton","stray","bogged","parched","wither_skeleton"].includes(root.realName))return;
    const state=root.userData.logixyAim??={start:null,amount:0};
    const flags=e.metadata?.[8];
    if(typeof flags==="number"){
        if(flags&1)state.start??=performance.now();
        else state.start=null;
        state.hand=(flags&2)?"right":"left";
    }
    if(Number.isFinite(e.pitch))state.pitch=e.pitch;
}
function logixyArm(bone){
    // The Bedrock rig stores absolute pivots on nested bones. Rotate about
    // the model-space shoulder, compensating the parent's bind translation.
    const home=bone.position.clone(),offset=home.clone().set(0,0,0);
    for(let p=bone.parent;p?.isBone;p=p.parent)offset.add(p.position);
    return (lift,yaw)=>{
        bone.rotation.set(lift,yaw,0,"YXZ");
        bone.position.copy(offset).applyQuaternion(bone.quaternion).sub(offset).add(home);
    };
}
function logixyAimFrame(root,state,renderer){
    const now=performance.now(),dt=Math.min(80,now-(state.last??now-16));
    state.last=now;
    const bow=state.bow;
    if(!bow?.holder.parent||state.start===null||state.hand!==bow.hand||root.userData.logixyDeath){
        if(!state.amount)return;
        state.amount=Math.max(0,state.amount-dt/160);
    }else state.amount=Math.min(1,state.amount+dt/220);
    if(!state.arms){
        const left=root.getObjectByName("bone_leftArm"),right=root.getObjectByName("bone_rightArm");
        if(!left||!right)return;
        state.arms={left:logixyArm(left),right:logixyArm(right)};
    }
    const draw=state.start===null?0:Math.min(1,(now-state.start)/1000);
    const k=state.amount,sign=bow.hand==="left"?1:-1;
    const pitch=Math.max(-1,Math.min(1,state.pitch||0));
    const lift=k*(Math.PI/2+pitch+.12),yaw=sign*k*.34;
    state.arms[bow.hand](lift,yaw);
    state.arms[sign===1?"right":"left"](lift+k*.09,-sign*k*(.76-.34*draw));
    // Keep the string vertical as the arm rises.
    bow.holder.position.z=6.5-2*k;
    bow.holder.rotation.set(-lift,Math.PI/2-yaw,0,"XYZ");
    const stage=state.start===null||!k?0:draw>=.9?3:draw>=.65?2:1;
    if(stage===bow.stage)return;
    if(!bow.models[stage]){
        const item=renderer.getItemMesh(bow.item,{"minecraft:display_context":"thirdperson",
            "minecraft:using_item":true,"minecraft:use_duration":[0,1,13,18][stage]});
        if(!item?.mesh)return;
        item.mesh.rotation.z=-3*Math.PI/4;
        bow.models[stage]=item.mesh;
        bow.holder.add(item.mesh);
        const cleanup=bow.holder.additionalCleanup;
        bow.holder.additionalCleanup=()=>{cleanup?.();item.cleanup?.()};
    }
    bow.models[bow.stage].visible=false;
    bow.models[stage].visible=true;
    bow.stage=stage;
}'''

TURN = '''function logixyBoatTurn(world,root,yaw){
    const hints=root.userData.renderHints;
    if(!hints?.localVehicle||hints.passengerLayout!=="boat")return false;
    let turn=world.logixyBoatTurn;
    if(turn?.root!==root){
        world.logixyBoatTurn={root,target:yaw,offset:0,time:0,sample:logixyBoatCamera};
        root.rotation.y=yaw;
    }else{
        const diff=Math.atan2(Math.sin(yaw-turn.target),Math.cos(yaw-turn.target));
        if(Math.abs(diff)>1e-7){
            const now=performance.now();
            const previous=turn.offset*Math.max(0,1-(now-turn.time)/50);
            turn.offset=Math.abs(diff)<.45?previous-diff:0;
            turn.target+=diff;
            turn.time=now;
        }
    }
    return true;
}
function logixyBoatCamera(world,yaw){
    const turn=world.logixyBoatTurn;
    if(!turn)return yaw;
    const root=turn.root;
    if(!root.parent||!root.userData.renderHints?.localVehicle){
        world.logixyBoatTurn=null;
        return yaw;
    }
    // Both have already turned by one physics tick. Apply the same decaying
    // offset to the rendered hull and camera, leaving mouse look immediate.
    const offset=turn.offset*Math.max(0,1-(performance.now()-turn.time)/50);
    root.rotation.y=turn.target+offset;
    return yaw+offset;
}'''

def once(s,old,new):
    if s.count(old)!=1:
        raise ValueError('Unexpected skeleton hook: '+old)
    return s.replace(old,new)

def render(s,worker):
    marker='this.addAntiZfightingOffset(this.baseYaw)'
    s=once(s,marker,'this.addAntiZfightingOffset(this.worldRenderer.logixyBoatTurn?.sample(this.worldRenderer,this.baseYaw)??this.baseYaw)')
    marker='a===0?s.rotation.y=c+u:' if worker else '0===eu?B.rotation.y=ep+eg:'
    args='s,l' if worker else 'B,ef'
    s=once(s,marker,f'logixyBoatTurn(this.worldRenderer,{args})?void 0:'+marker)
    marker='function logixyBurning(root,entity){'
    s=once(s,marker,TURN+AIM+marker+'logixyAimState(root,entity);')
    marker='holder.position.z=6.5;'
    hand='t' if worker else 'x'
    s=once(s,marker,marker+'''
        const aim=root.userData.logixyAim??={start:null,amount:0};
        aim.bow={item,holder,hand:HAND,models:[mesh],stage:0};'''.replace('HAND',hand))
    obj='s' if worker else 'ei'
    marker=f'logixyEffects({obj},this.worldRenderer)'
    return once(s,marker,marker+f',{obj}.userData.logixyAim&&logixyAimFrame({obj},{obj}.userData.logixyAim,this)')

def generate(root,name):
    s=render((root/name).read_text(),False)
    worker,=re.findall(r'new Worker\("(threeWorker\.logixy-arrows-[a-f0-9]+\.js)"\)',s)
    data=render((root/worker).read_text(),True).encode()
    target='threeWorker.logixy-aim-'+sha256(data).hexdigest()[:12]+'.js'
    (root/target).write_bytes(data)
    data=s.replace(worker,target).encode()
    path='./static/js/918.logixy-aim-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
