"""Merge modern map patches and render the same pixels in hand and in frames."""
from hashlib import sha256
import re


PACKETS = '''
if(this.version==="26.1"){
    const id=m.itemDamage;
    if(!this.isActive||!Number.isInteger(id)||id<0)return false;
    const cache=this.logixyMaps??=new Map();
    let state=cache.get(id);
    if(!state){
        state={pixels:new Uint8Array(16384)};
        cache.set(id,state);
    }
    if(m.icons)state.icons=m.icons;
    const {x,y,columns:w,rows:h,data}=m;
    if(!w||!h||x<0||y<0||x+w>128||y+h>128||data?.length!==w*h)return false;
    for(let i=0;i<h;i++)state.pixels.set(data.subarray(i*w,(i+1)*w),(y+i)*128+x);
    if(!state.pending)state.pending=setTimeout(()=>{
        state.pending=null;
        S(state.pixels,id,this.majorVersion).then(png=>{
            if(this.maps[id]===png)return;
            this.maps[id]=png;
            this.emit("new_map",{id,png,name:"map_"+id+".png"});
        }).catch(console.error);
    },80);
    return true;
}
'''

HAND = '''
function logixyMapHand(hand,scene){
    const item=hand.lastHeldItem?.fullItem;
    if(item?.name!=="filled_map")return;
    const id=item.components?.find(c=>c.type==="map_id")?.data??item.nbt?.value?.map?.value;
    const url=this.cachedMapsImages[id];
    if(!url)return;
    let state=hand.logixyMap;
    if(!state){
        const canvas=typeof OffscreenCanvas!=="undefined"?new OffscreenCanvas(144,144):document.createElement("canvas");
        canvas.width=canvas.height=144;
        const texture=new FX.CanvasTexture(canvas);
        texture.magFilter=texture.minFilter=1003;texture.generateMipmaps=false;
        const plane=new FX.Mesh(new FX.PlaneGeometry(1,1),new FX.MeshBasicMaterial({map:texture,toneMapped:false}));
        state=hand.logixyMap={plane,texture,ctx:canvas.getContext("2d")};
    }
    if(state.url!==url){
        state.url=url;
        state.source?.dispose();
        state.source=this.loadMap(url);
        if(state.id!==id)state.ready=false;
        state.id=id;
    }
    const image=state.source.image;
    const icons=globalThis.bot?.mapDownloader?.logixyMaps?.get(id)?.icons;
    if(image?.width&&(state.image!==image||state.icons!==icons)){
        const ctx=state.ctx;
        ctx.fillStyle="#765535";ctx.fillRect(0,0,144,144);
        ctx.fillStyle="#e1cf9f";ctx.fillRect(2,2,140,140);
        ctx.fillStyle="#b49b73";ctx.fillRect(7,7,130,130);
        ctx.fillStyle="#d6c499";ctx.fillRect(8,8,128,128);
        ctx.drawImage(image,8,8);
        for(const icon of icons??[]){
            if(icon.type!==0)continue;
            ctx.save();ctx.translate(72+icon.x/2,72+icon.z/2);
            ctx.rotate(icon.direction*Math.PI/8);
            ctx.beginPath();ctx.moveTo(0,4);ctx.lineTo(-3,-3);ctx.lineTo(0,-2);ctx.lineTo(3,-3);ctx.closePath();
            ctx.strokeStyle="#222";ctx.stroke();ctx.fillStyle="#fff";ctx.fill();ctx.restore();
        }
        state.image=image;state.icons=icons;state.ready=true;state.texture.needsUpdate=true;
    }
    if(!state.ready)return;
    const plane=state.plane,side=hand.offHand?-1:1;
    const half=Math.tan(hand.camera.fov*Math.PI/360);
    const down=Math.max(0,Math.min(1,-hand.worldRenderer.cameraShake.getBaseRotation().pitch/.85));
    const size=half*(.79+.52*down);
    plane.scale.setScalar(size);
    plane.position.set(side*(hand.camera.aspect*half-size*.78)*(1-down),-half*(.36-.34*down),-1);
    plane.rotation.set(-.22*(1-down),-.11*side*(1-down),.07*side*(1-down));
    scene.add(plane);
    hand.cameraGroup.visible=false;
    return plane;
}
'''


def once(text, anchor, replacement):
    if text.count(anchor)!=1:
        raise ValueError('Unexpected map anchor: '+anchor)
    return text.replace(anchor,replacement)


def render(text, worker):
    if worker:
        text=once(text,'const logixyFX={Mesh:He,','const logixyFX={PlaneGeometry:Ln,Mesh:He,')
        text=once(text,'if(b)o.scale.set(16/12,16/12,1),this.addMapModel','if(b!=null)o.scale.set(16/12,16/12,1),this.addMapModel')
        text=once(text,'c?l.position.set(0,0,.499):l.position.set(0,0,.437)','l.position.set(0,0,c?-.001:-.064)')
        text=once(text,'i.material.map=this.loadMap(t),i.material.needsUpdate','i.material.map?.dispose(),i.material.map=this.loadMap(t),i.material.needsUpdate')
        marker='updateMap(e,t){this.cachedMapsImages[e]=t;'
        draw='t.render(o,this.camera),l&&t.setViewport'
        scene='o'
    else:
        text=once(text,'if(td)ec.scale.set(16/12,16/12,1),this.addMapModel','if(td!=null)ec.scale.set(16/12,16/12,1),this.addMapModel')
        text=once(text,'et?ee.position.set(0,0,.499):ee.position.set(0,0,.437)','ee.position.set(0,0,et?-.001:-.064)')
        text=once(text,'ee.material.map=this.loadMap(x),ee.material.needsUpdate','ee.material.map?.dispose(),ee.material.map=this.loadMap(x),ee.material.needsUpdate')
        marker='m.updateMap=function(m,x){this.cachedMapsImages[m]=x;'
        draw='x.render(et,this.camera),ei&&x.setViewport'
        scene='et'
    anchor='function logixyEffects(root,world){'
    text=once(text,anchor,(HAND.replace('FX.', 'logixyFX.') if worker else HAND)+anchor)
    text=once(text,marker,marker+'this.logixyMapHand=logixyMapHand;')
    return once(text,draw,'const sheet=this.worldRenderer.entities.logixyMapHand?.(this,'+scene+');'+
                draw.replace('this.camera),','this.camera);if(sheet){sheet.removeFromParent();this.cameraGroup.visible=true}'))


def generate(root,main,shared):
    def read(path):
        data=(root/path).read_bytes()
        if sha256(data).hexdigest()[:12]!=path[-15:-3]:
            raise ValueError('Unexpected map input: '+path)
        return data.decode()

    def write(prefix,source):
        data=source.encode()
        path=prefix+'.logixy-maps-'+sha256(data).hexdigest()[:12]+'.js'
        (root/path).write_bytes(data)
        return path

    ui=once(read(main),'var updateHeldMap=function(){n(null);','if(bot.version==="26.1")return;var updateHeldMap=function(){n(null);')
    text=once(read(shared),'onMapPacket(m){if(!this.isActive)', 'onMapPacket(m){'+PACKETS+'if(!this.isActive)')
    text=once(text,'"1.21":"1.16"},Q=Object.keys(O);','"1.21":"1.16","26.1":"1.16"},Q=Object.keys(O);')
    source=render(text,False)
    worker,=re.findall(r'new Worker\("(threeWorker\.logixy-swim-[a-f0-9]+\.js)"\)',source)
    target=write('threeWorker',render(read(worker),True))
    return write('./static/js/index',ui),write('./static/js/918',once(source,worker,target))
