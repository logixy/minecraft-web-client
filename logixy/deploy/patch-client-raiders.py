"""Weapon sockets for the flat Java rigs and broken Bedrock item pivots."""
from hashlib import sha256
import re

WEAPONS = '''function logixyWeapon(root,item,hand,holder,key,renderer){
    const kind=root.realName;
    if(!["pillager","piglin","piglin_brute","zombified_piglin","vindicator"].includes(kind))return false;
    const cross=item.name==="crossbow";
    if(!cross&&!/_(axe|sword)$/.test(item.name))return false;
    const model=root.children.find(c=>c.name==="mesh");
    if(!model)return false;
    const side=hand==="left"?1:-1;
    const arms=[];
    if(kind==="pillager"||kind==="piglin"){
        // These rigs store vertices relative to the feet, not the shoulder.
        // Piglin sleeves and the inner arms must move as a pair.
        for(const arm of model.children){
            if(arm.name!=="RightArm"&&arm.name!=="LeftArm")continue;
            const sign=arm.name==="RightArm"?1:-1;
            if(!cross&&sign!==side)continue;
            const pivot=arm.position.clone().set(sign*.375,1.375,0);
            arms.push({arm,sign,pivot,home:arm.position.clone(),rotation:arm.rotation.clone()});
        }
    }
    const models=[];
    const projectiles=item.components?.find(c=>c.type==="charged_projectiles")?.data?.projectiles;
    const weapon={holder,arms,side,cross,loaded:!!projectiles?.length,models,stage:-1};
    weapon.select=stage=>{
        if(stage===weapon.stage)return true;
        if(!models[stage]){
            const props={"minecraft:display_context":"thirdperson"};
            if(stage===4)props["minecraft:charge_type"]="arrow";
            else if(stage){
                props["minecraft:using_item"]=true;
                props["minecraft:crossbow/pull"]=[0,.1,.65,1][stage];
            }
            const part=renderer.getItemMesh(item,props);
            if(!part?.mesh)return false;
            part.mesh.rotation.z=cross ? -Math.PI/4 : -.18;
            part.mesh.scale.setScalar(cross ? .94 : .8);
            models[stage]=part;
            holder.add(part.mesh);
        }
        if(models[weapon.stage])models[weapon.stage].mesh.visible=false;
        models[stage].mesh.visible=true;
        weapon.stage=stage;
        return true;
    };
    if(!weapon.select(weapon.loaded?4:0))return false;
    holder.name=key;
    model.add(holder);
    holder.additionalCleanup=()=>{
        for(const part of models)part?.cleanup?.();
        for(const {arm,home,rotation} of arms){arm.position.copy(home);arm.rotation.copy(rotation)}
        if(root.userData.logixyWeapon===weapon)delete root.userData.logixyWeapon;
    };
    if(!cross){
        holder.rotation.set(0,side*1.03,0,"YXZ");
        holder.position.set(side*.49,1.01,-.4);
    }
    if(cross||arms.length){
        root.userData.logixyWeapon=weapon;
        logixyWeaponFrame(root);
    }
    return true;
}
function logixyWeaponFlags(root,e){
    if(root.realName!=="pillager"&&root.realName!=="piglin")return;
    const data=root.userData,flag=e.metadata?.[root.realName==="pillager"?17:18];
    if(flag===true)data.logixyCharge??=performance.now();
    else if(flag===false)delete data.logixyCharge;
    if(Number.isFinite(e.pitch))data.logixyPitch=e.pitch;
}
function logixyWeaponFrame(root){
    const data=root.userData,w=data.logixyWeapon;
    if(!w?.holder.parent)return;
    const {side,holder,cross}=w;
    const charging=cross&&!w.loaded&&data.logixyCharge!=null;
    const pull=charging?Math.min(1,(performance.now()-data.logixyCharge)/1250):0;
    const aim=w.loaded ? 1 : charging ? .35+.45*pull : 0;
    const pitch=Math.max(-.9,Math.min(.9,data.logixyPitch||0));
    if(cross){
        w.select(w.loaded?4:charging?(pull>=.9?3:pull>=.58?2:1):0);
        holder.position.set(side*(.21-.15*aim),1.04+aim*(.34+.55*Math.sin(pitch)),-.62-.14*aim);
        holder.rotation.set(-1.07-aim*(.5-pitch),side*(.66-.66*aim),side*.12*(1-aim),"YXZ");
    }
    for(const {arm,sign,pivot} of w.arms){
        const main=sign===side;
        const lift=cross ? .93+aim*(.64+pitch)-(main&&charging ? .18*pull : 0) : .32;
        const yaw=cross ? sign*(main ? .29+.24*aim : .85-.26*aim) : 0;
        arm.rotation.set(lift,yaw,0,"YXZ");
        arm.position.copy(pivot).applyQuaternion(arm.quaternion).negate().add(pivot);
        arm.updateMatrix();
    }
}'''

def render(source,worker):
    marker='if(!n)return;let m=this.getItemMesh(n,' if worker else 'if(C){var el=this.getItemMesh(C,'
    hook=('if(n&&!i&&logixyWeapon(e,n,t,new Ut,o,this))return;' if worker else
          'if(C&&!S&&logixyWeapon(m,C,x,new ex.T,O,this))return;')
    for old,new in [
        (marker,hook+marker),
        ('function logixyBurning(root,entity){',WEAPONS+'function logixyBurning(root,entity){logixyWeaponFlags(root,entity);'),
        ('function logixyEffects(root,world){','function logixyEffects(root,world){if(root.userData.logixyWeapon)logixyWeaponFrame(root);')
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected mob equipment hook: '+old)
        source=source.replace(old,new)
    return source

def generate(root,name):
    s=render((root/name).read_text(),False)
    worker,=re.findall(r'new Worker\("(threeWorker\.logixy-aim-[a-f0-9]+\.js)"\)',s)
    data=render((root/worker).read_text(),True).encode()
    target='threeWorker.logixy-raiders-'+sha256(data).hexdigest()[:12]+'.js'
    (root/target).write_bytes(data)
    data=s.replace(worker,target).encode()
    path='./static/js/918.logixy-raiders-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
