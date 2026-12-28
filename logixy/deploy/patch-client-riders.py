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
    # Mob positions are also the baseline for relative server packets.
    # The controlled vehicle has a separate simulation. Keep items and projectiles.
    source = replace(source, 'function canSimulateEntity(x){return!(!x||',
        'function canSimulateEntity(x){return!(!x||/^(?:animal|mob|ambient|hostile|passive|water_creature)$/.test(x.type)||/(?:^|_)minecart$/.test(x.name)||')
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
    source = replace(source, 'var eC="minecart"===el?', 'var eC=!eI.playerObject?logixyMobSeat(ec,eI):"minecart"===el?')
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
    # The built-in pig mesh uses 64x32 UVs. Bake its matching overlay
    # once per renderer, without adding meshes or changing the shared skin.
    pig = '''let logixyPigTexture;
    const logixyPigStates=new WeakMap();
    function logixyPig(mesh,entity,load){
        if(!mesh||entity.name!=="pig")return;
        const material=mesh.getObjectByName("geometry_default")?.material;
        if(!material?.map)return;
        const wearing=entity.equipment?.[7]?.name==="saddle";
        const state=logixyPigStates.get(material);
        if(!wearing){
            if(state){
                material.map=state.base;
                logixyPigStates.delete(material);
            }
            return;
        }
        if(state)return;
        const next={base:material.map};
        logixyPigStates.set(material,next);
        if(!logixyPigTexture){
            const dir="/webplay/client/textures/entity/pig/";
            logixyPigTexture=Promise.all([load(dir+"pig.png").promise,load(dir+"pig_saddle.png").promise])
            .then(([skin,overlay])=>{
                skin.image.getContext("2d").drawImage(overlay.image,0,0);
                skin.flipY=false;
                skin.magFilter=next.base.magFilter;
                skin.minFilter=next.base.minFilter;
                skin.needsUpdate=true;
                return skin;
            }).catch(error=>{
                logixyPigTexture=null;
                console.warn("Pig saddle texture",error);
                return null;
            });
        }
        logixyPigTexture.then(texture=>{
            if(logixyPigStates.get(material)!==next)return;
            if(texture)material.map=texture;
            else logixyPigStates.delete(material);
        });
    }'''
    hook = 'function logixyCat('
    source = replace(source, hook, pig+hook)
    worker = replace(worker, hook, pig+hook)
    main_hook = 'logixyCat(ec,m,this.mcData,e2.Zj);'
    worker_hook = 'logixyCat(o,e,this.mcData,om);'
    source = replace(source, main_hook, main_hook+'logixyPig(ec,m,e2.qb);')
    worker = replace(worker, worker_hook, worker_hook+'logixyPig(o,e,Md);')
    # Interpolate visual coordinates only. Do not restart an active tween
    # for duplicate positions sent with head rotation or equipment changes.
    motion = '''function logixyMotion(object,entity,duration,Tween){
        const data=object.userData,pos=entity.position;
        const remote=/^(?:animal|mob|ambient|hostile|passive|water_creature)$/.test(entity.type)
            ||/(?:^|_)minecart$/.test(entity.name);
        const point=data._tweenTarget;
        if(remote){
            const last=data.logixyGoal;
            if(duration&&data._posTween&&last&&last.x===pos.x&&last.y===pos.y&&last.z===pos.z)return;
            data.logixyGoal={x:pos.x,y:pos.y,z:pos.z};
            const dx=pos.x-point.x,dy=pos.y-point.y,dz=pos.z-point.z;
            if(!duration||dx*dx+dy*dy+dz*dz>64){
                data._posTween?.stop();
                data._posTween=undefined;
                Object.assign(point,data.logixyGoal);
                object.position.set(point.x,point.y,point.z);
                return;
            }
            duration=165;
        }
        data._posTween?.stop();
        data._posTween=new Tween(point).to({x:pos.x,y:pos.y,z:pos.z},duration)
            .onUpdate(()=>object.position.set(point.x,point.y,point.z)).start();
    }'''
    hook = 'function logixyPig('
    source = replace(source, hook, motion+hook)
    worker = replace(worker, hook, motion+hook)
    def replace_tween(code, start, call):
        i=code.index(start)
        j=code.index('.start()',i)+len('.start()')
        assert j-i < 400 and '._posTween=new ' in code[i:j]
        return replace(code, code[i:j], call)
    source = replace_tween(source, 'null==(er=B.userData._posTween)||er.stop(),B.userData._posTween=new',
                           'logixyMotion(B,m,es,eo.kX)')
    worker = replace_tween(worker, 's.userData._posTween?.stop(),s.userData._posTween=new ui',
                           'logixyMotion(s,e,u,ui)')
    # Camera movement mode server-vehicle is used by ridden minecarts.
    source = replace(source, 'case"server-vehicle":return B;', 'case"server-vehicle":return 165;')
    worker = replace(worker, 'case"server-vehicle":return rO;', 'case"server-vehicle":return 165;')
    path = emit(root, 'threeWorker.logixy-riders-', worker)
    source = replace(source, 'new Worker("threeWorker.js")', f'new Worker("{path}")')
    return emit(root, './static/js/918.logixy-riders-', source)
