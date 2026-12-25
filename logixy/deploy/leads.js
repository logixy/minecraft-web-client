const logixyLayers=new Map(),logixyCoats=new WeakMap();
function logixyLayer(path,load){
    if(!logixyLayers.has(path)){
        const request=load("/webplay/client/textures/entity/"+path+".png").promise
            .then(texture=>texture.image).catch(error=>{logixyLayers.delete(path);throw error});
        logixyLayers.set(path,request);
    }
    return logixyLayers.get(path);
}
function logixyTack(root,mesh,e,load){
    if(e.logixyLead!==undefined)logixyLink(root,e.logixyLead);
    if(!mesh)return;
    if(e.name==="leash_knot"){
        // The Bedrock cube is offset from the Java entity origin.
        mesh.getObjectByName("geometry_default")?.position.set(.5,-.25,.5);
        return;
    }
    const pack=e.name==="donkey"||e.name==="mule";
    if(!pack&&e.name!=="horse"&&e.name!=="skeleton_horse"&&e.name!=="zombie_horse")return;
    const saddle=e.equipment?.[7]?.name==="saddle",bags=pack&&!!e.metadata?.[19];
    const ridden=!!e.renderHints?.passengerIds?.length;
    mesh.traverse(o=>{
        if(!o.isMesh)return;
        let show;
        if(o.name==="Bag1"||o.name==="Bag2")show=bags;
        else if(o.name.startsWith("MuleEar"))show=pack;
        else if(o.name==="Ear1"||o.name==="Ear2")show=!pack;
        else if(o.name.startsWith("SaddleMouthLine"))show=saddle&&ridden;
        else if(o.name.startsWith("Saddle")||o.name==="HeadSaddle")show=saddle;
        else return;
        o.visible=show&&!(e.metadata?.[0]&32);
    });
    const mat=mesh.getObjectByName("Body")?.material;
    if(!mat)return;
    const variant=e.metadata?.[19]||0;
    const coat=["white","creamy","chestnut","brown","black","gray","darkbrown"][variant&255]||"white";
    const skin=pack?e.name:e.name==="horse"?"horse_"+coat:e.name==="skeleton_horse"?"horse_skeleton":"horse_zombie";
    const paths=["horse/"+skin];
    const marking=["","white","whitefield","whitedots","blackdots"][(variant>>8)&255];
    if(e.name==="horse"&&marking)paths.push("horse/horse_markings_"+marking);
    const item=e.equipment?.[6];
    const metal=/^(leather|iron|golden|diamond|copper|netherite)_horse_armor$/.exec(item?.name)?.[1];
    const dye=item?.components?.find(c=>c.type==="dyed_color"||c.type==="minecraft:dyed_color")?.data;
    const rgb=metal==="leather"?(dye?.rgb??dye??0xa06540)&0xffffff:null;
    if(metal)paths.push("equipment/horse_body/"+(metal==="golden"?"gold":metal));
    if(rgb!==null)paths.push("equipment/horse_body/leather_overlay");
    if(saddle)paths.push("equipment/"+e.name+"_saddle/saddle");
    const key=paths.join(",")+":"+rgb,old=logixyCoats.get(mat);
    if(old?.key===key)return;
    const state={key,map:old?.map};
    logixyCoats.set(mat,state);
    Promise.all(paths.map(p=>logixyLayer(p,load))).then(images=>{
        if(logixyCoats.get(mat)!==state)return;
        const canvas=typeof OffscreenCanvas!=="undefined"?new OffscreenCanvas(64,64):document.createElement("canvas");
        canvas.width=canvas.height=64;
        const ctx=canvas.getContext("2d");
        for(let i=0;i<images.length;i++){
            let image=images[i];
            if(paths[i]==="equipment/horse_body/leather"){
                const tint=ctx.createImageData(64,64),pixels=image.getContext("2d").getImageData(0,0,64,64).data;
                tint.data.set(pixels);
                for(let j=0;j<pixels.length;j+=4){
                    tint.data[j]*=(rgb>>16&255)/255;
                    tint.data[j+1]*=(rgb>>8&255)/255;
                    tint.data[j+2]*=(rgb&255)/255;
                }
                const layer=typeof OffscreenCanvas!=="undefined"?new OffscreenCanvas(64,64):document.createElement("canvas");
                layer.width=layer.height=64;
                layer.getContext("2d").putImageData(tint,0,0);
                image=layer;
            }
            ctx.drawImage(image,0,0);
        }
        const map=new FX.CanvasTexture(canvas);
        map.magFilter=map.minFilter=1003;map.generateMipmaps=false;
        mat.map=map;state.map?.dispose();state.map=map;
    }).catch(()=>{if(logixyCoats.get(mat)===state)logixyCoats.delete(mat)});
}

function logixyLink(root,link){
    const data=root.userData,old=data.logixyRope;
    if(old?.link.id===link?.id)return;
    if(old){
        root.remove(old.mesh);
        old.mesh.geometry.dispose();old.mesh.material.dispose();
        delete data.logixyRope;
    }
    if(!link)return;
    const geo=new FX.BufferGeometry(),indices=[],colors=[];
    // Two crossing strips with alternating strands. Reuse buffers on movement.
    for(let i=0;i<24;i++){
        for(let j=0;j<2;j++){
            const n=i*8+j*4;
            indices.push(n,n+1,n+2,n+2,n+1,n+3);
            for(let k=0;k<4;k++)colors.push(...(i%2?[.27,.14,.055]:[.42,.24,.1]));
        }
    }
    const pos=new FX.Float32BufferAttribute(new Float32Array(24*8*3),3);
    geo.setIndex(indices);geo.setAttribute("position",pos);
    geo.setAttribute("color",new FX.Float32BufferAttribute(colors,3));
    const mesh=new FX.Mesh(geo,new FX.MeshBasicMaterial({vertexColors:true,side:2}));
    mesh.name="logixy_lead";mesh.frustumCulled=false;mesh.visible=false;
    root.add(mesh);
    data.logixyRope={link,mesh,pos,end:root.position.clone()};
}
function logixyRopeFrame(root,world){
    const {mesh,link,end,pos}=root.userData.logixyRope;
    const first=link.local&&world.playerStateReactive.perspective==="first_person";
    const target=first?world.camera:link.local?world.entities.playerEntity:world.entities.entities[link.id];
    if(!target){mesh.visible=false;return}
    const other=target.originalEntity;
    if(first){
        const half=.58*Math.tan(target.fov*Math.PI/360);
        end.set(half*Math.min(1.04,target.aspect*1.03),-half*.68,-.58);
    }
    else if(other?.name==="leash_knot")end.set(0,.375,0);
    else if(link.local||other?.name==="player")end.set(-.36,1,-.28);
    else end.set(0,(other?.height||1)*.7,0);
    root.worldToLocal(target.localToWorld(end));
    const e=root.originalEntity;
    const equine=/^(horse|donkey|mule|skeleton_horse|zombie_horse)$/.test(e.name);
    const y=equine?(e.name==="donkey"?1.24:1.55):(e.height||1)*.72;
    const z=equine?-.77:-(e.width||.6)*.38;
    const dx=end.x,dy=end.y-y,dz=end.z-z,d=Math.hypot(dx,dz);
    const sag=Math.min(.65,d*.16),w=.016,wx=d?w*dz/d:w,wz=d?-w*dx/d:0;
    for(let i=0;i<=24;i++){
        const t=i/24,a=dx*t,b=y+dy*t-sag*4*t*(1-t),c=z+dz*t;
        for(let n=i*8-6;n<=i*8;n+=6){
            if(n<0||n>=192)continue;
            pos.setXYZ(n,a-wx,b,c-wz);pos.setXYZ(n+1,a+wx,b,c+wz);
            pos.setXYZ(n+4,a,b-w,c);pos.setXYZ(n+5,a,b+w,c);
        }
    }
    pos.needsUpdate=true;mesh.visible=true;
}
