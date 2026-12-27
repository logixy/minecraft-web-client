"""First-person shield pose and protocol 775 hand selection."""
from hashlib import sha256
import re


MODEL = '''
function logixyShield(hand,scene){
    if(hand.lastHeldItem?.name!=="shield")return;
    let state=hand.logixyShield;
    if(!state){
        const group=new FX.Group();
        state=hand.logixyShield={group,amount:0,time:performance.now()};
        fetch("./textures/entity/shield/shield_base_nopattern.png")
        .then(r=>r.blob()).then(createImageBitmap).then(image=>{
            if(hand.disposed){image.close();return}
            const canvas=new OffscreenCanvas(64,64);
            canvas.getContext("2d").drawImage(image,0,0);
            image.close();
            const map=new FX.CanvasTexture(canvas);
            map.magFilter=map.minFilter=1003;map.generateMipmaps=false;
            const material=new FX.MeshBasicMaterial({map,toneMapped:false,side:2});
            function face(w,h,x,y,z,angle,u,v){
                const geo=new FX.PlaneGeometry(w,h),uv=geo.attributes.uv;
                for(let i=0;i<uv.count;i++)uv.setXY(i,(u+w*uv.getX(i))/64,1-(v+h*(1-uv.getY(i)))/64);
                const mesh=new FX.Mesh(geo,material);
                mesh.position.set(x,y,z);mesh.rotation.y=angle;group.add(mesh);
            }
            face(12,22,0,0,0,0,1,1);
            for(const sign of [-1,1]){
                face(1,22,sign*6,0,-.5,sign*Math.PI/2,0,1);
                face(6,2,0,sign*2,3,Math.PI/2,28,6);
            }
            face(2,6,0,0,6,0,26,6);
            state.ready=true;
        }).catch(console.warn);
    }
    if(!state.ready)return;
    const use=hand.worldRenderer.playerStateReactive.itemUseSession;
    const flags=globalThis.bot?.entity?.metadata?.[8];
    const active=use?.action==="SHIELD"&&use.status==="active"&&use.hand===Number(hand.offHand)
        &&(flags==null||(flags&3)===(hand.offHand?3:1));
    const now=performance.now(),step=Math.min(1,(now-state.time)/145);
    state.time=now;
    state.amount=Math.max(0,Math.min(1,state.amount+(active?step:-step)));
    const t=state.amount,side=hand.offHand?-1:1,half=Math.tan(hand.camera.fov*Math.PI/360);
    const group=state.group;
    group.scale.setScalar(half*(.068+.013*t));
    group.rotation.set(-.12,side*(-.54+.34*t),side*(.21-.16*t));
    group.position.set(side*half*((hand.camera.aspect-.54)*(1-t)+.54*t),half*(-1.16+.56*t),-1);
    scene.add(group);hand.cameraGroup.visible=false;
    return group;
}
'''


def once(text, key, value):
    if text.count(key) != 1:
        raise ValueError('Unexpected shield anchor: '+key)
    return text.replace(key, value)


def render(text, worker):
    anchor = 'function logixyMapHand(hand,scene){'
    text = once(text, anchor, (MODEL.replace('FX.', 'logixyFX.') if worker else MODEL)+anchor)
    method = 'updateMap(e,t){this.cachedMapsImages[e]=t;' if worker else 'm.updateMap=function(m,x){this.cachedMapsImages[m]=x;'
    prefix = 'logixyShield(hand,scene){return logixyShield(hand,scene)}' if worker else 'm.logixyShield=logixyShield,'
    text = once(text, method, prefix+method)
    scene = 'o' if worker else 'et'
    key = 'const sheet=this.worldRenderer.entities.logixyMapHand?.(this,'+scene+');'
    return once(text, key, key[:-1]+'||this.worldRenderer.entities.logixyShield(this,'+scene+');')


def generate(root, shared):
    def build(path, source):
        data = source.encode()
        target = path.split('.logixy-maps-')[0]+'.logixy-shield-'+sha256(data).hexdigest()[:12]+'.js'
        (root/target).write_bytes(data)
        return target

    def read(path):
        data = (root/path).read_bytes()
        if sha256(data).hexdigest()[:12] != path[-15:-3]:
            raise ValueError('Unexpected shield input: '+path)
        return data.decode()

    text = render(read(shared), False)
    # A durability update replaces the stack object without changing slots.
    key = 'this.itemBeingUsed&&!this.itemBeingUsed.isOffhand&&this.stopUsingItem()'
    text = once(text, key, '''const use=this.itemBeingUsed;
        if(use?.name==="shield"&&!use.isOffhand&&this.bot.heldItem?.name==="shield"&&
           this.bot.quickBarSlot===use.shieldSlot)return;
        '''+key)
    key = 'this.itemBeingUsed={item:m,isOffhand:x,name:m.name}'
    text = once(text, key, key[:-1]+',shieldSlot:C}')
    text = once(text, '&&!!n&&(n==="bow"||', '&&!!n&&(n==="shield"||n==="bow"||')
    key = 'bowAtEntity(entity){'
    text = once(text, key, '''
shieldHand(){
    if(this.bot.version!=="26.1")return -1;
    const name=this.bot.heldItem?.name;
    if(name==="shield")return 0;
    if(this.bot.inventory.slots[45]?.name==="shield"&&(!name||name==="mace"||name.endsWith("_sword")))return 1;
    return -1;
}'''+key)
    text = once(text, 'if(offhand&&bot.inventory.slots[45]?.name!=="bow")return false;',
                'const shield=this.shieldHand();if(shield<0&&offhand&&bot.inventory.slots[45]?.name!=="bow")return false;')
    text = once(text, 'if(offhand&&main&&!["arrow","spectral_arrow","tipped_arrow"]',
                'if(shield<0&&offhand&&main&&!["arrow","spectral_arrow","tipped_arrow"]')
    text = once(text, 'this.startUsingItem(offhand?bot.inventory.slots[45]:main,offhand);',
                'const left=shield<0?offhand:shield===1;this.startUsingItem(left?bot.inventory.slots[45]:main,left);')
    key = 'if(C||!m){let m=!C&&(0,et.isItemActivatable)'
    text = once(text, key, '''const shield=this.shieldHand();
    if(shield>=0){
        if(!m||!(0,en.isBlockActivatable)(m.name)||this.bot.getControlState("sneak"))
            this.startUsingItem(shield?S:this.bot.heldItem,shield===1);
    }else '''+key)
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-maps-[a-f0-9]+\.js)"\)', text)
    return build(shared, once(text, worker, build(worker, render(read(worker), True))))
