"""Appearance hooks for the pinned 26.1 client, including its Three worker."""


def once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Unexpected appearance hook: ' + old)
    return source.replace(old, new)


def main(source):
    # Status 3 starts the death pose. The later entity_destroy removes it.
    source = once(source, 't.add(e.id),null==(n=b.worldView)||n.emit("entity",{id:e.id,delete:!0})',
                  't.add(e.id),null==(n=b.worldView)||n.emit("entity",{id:e.id,delete:!0,logixyDeath:true})')
    # The generated 3D inventory thumbnail is just the head half. The pinned
    # item atlas includes a complete inventory sprite for every dye.
    source = once(source, 'function resolveItemTextures(e){var t,n;', '''function resolveItemTextures(e){var t,n;
        if(e.name?.endsWith("_bed")&&!e.components?.some?.(c=>c.type==="item_model"||c.type==="custom_model_data")){
            const r=appViewer?.resourcesManager?.currentResources;
            const atlas=r?.itemsAtlasImage,json=r?.itemsAtlasJson;
            const tile=json?.textures["invsprite_"+e.name],size=json?.tileSize;
            if(tile&&atlas&&size){
                const texture=extractSpriteDataUrl("items",[tile.u*atlas.width,tile.v*atlas.height,size,size]);
                if(texture)return {texture};
            }
        }''')
    # The inventory cube renderer only takes atlas coordinates, not tintIndex.
    # Make a small icon atlas; the supplied sides already include green turf.
    grass = '''const logixyGrassIcons=new WeakMap();
    function logixyGrass(){
        const resources=appViewer.resourcesManager.currentResources;
        const atlas=resources.blocksAtlasImage,json=resources.blocksAtlasJson;
        const top=json?.textures.grass_block_top,side=json?.textures.grass_block_side;
        if(!atlas||!top||!side||!json.tileSize)return;
        if(logixyGrassIcons.has(atlas))return logixyGrassIcons.get(atlas);
        const x=top.u*atlas.width,y=top.v*atlas.height,w=json.tileSize,h=w;
        const canvas=document.createElement("canvas");
        canvas.width=w*2;canvas.height=h;
        const ctx=canvas.getContext("2d");
        ctx.drawImage(atlas,x,y,w,h,0,0,w,h);
        const image=ctx.getImageData(0,0,w,h),pixels=image.data;
        for(let i=0;i<pixels.length;i+=4){
            pixels[i]*=145/255;pixels[i+1]*=189/255;pixels[i+2]*=89/255;
        }
        ctx.putImageData(image,0,0);
        ctx.drawImage(atlas,side.u*atlas.width,side.v*atlas.height,w,h,w,0,w,h);
        const icon={source:canvas.toDataURL(),top:{slice:[0,0,w,h]},
            left:{slice:[w,0,w,h]},right:{slice:[w,0,w,h]}};
        logixyGrassIcons.set(atlas,icon);
        return icon;
    }'''
    source = once(source, 'function buildBlockTexture(e){', grass+'function buildBlockTexture(e){')
    # Once connected, 26.1 selects a pre-rendered gray item slice instead of
    # blockData. Resolve both paths before that choice, retaining custom models.
    source = once(source, 'if(o.blockData){var i=buildBlockTexture(o.blockData);',
                  '''if(e.name==="grass_block"&&!e.components?.some?.(c=>c.type==="item_model"||c.type==="custom_model_data")){
                      const icon=logixyGrass();
                      if(icon)return {blockTexture:icon};
                  }
                  if(o.blockData){var i=buildBlockTexture(o.blockData);''')
    source = once(source, 'if(e.name==="potion"||', 'if(e.name==="lily_pad"||e.name?.startsWith("leather_")||e.name==="potion"||')
    source = once(source, 'LogixyPotions?.icon(e,getAtlas("items"))', 'LogixyPotions?.icon(e,getAtlas(e.name==="lily_pad"?"blocks":"items"))')
    # Mineflayer exposes a computed equipment array. Notify the viewer without
    # writing to a temporary array in reverse order.
    source = once(source, 'var t,n=bot.inventory.slots[e];bot.entity.equipment[e-3]=n,null==',
                  'var t;null==')
    # Use the same nickname/UUID lookup as Gravit, but over same-origin HTTPS.
    # Player info may arrive before the local entity or without a textures property.
    source = once(source, 'e.entity===bot.entity&&(appViewer.playerState.reactive.playerSkin=r)',
                  'e.username===bot.username&&logixyOwnSkin()')
    return once(source, 'bot.on("playerJoined",updateSkin)', '''
        function logixyOwnSkin(){
            if(bot.username)appViewer.playerState.reactive.playerSkin=
                "/lc/getSkin.php?type=skin&user="+encodeURIComponent(bot.username);
        }
        logixyOwnSkin();
        bot.on("spawn",logixyOwnSkin);
        bot.on("playerJoined",updateSkin)''')


MOB_EFFECTS = '''
let logixyHeartMaterial;
function logixyHearts(root,start){
    const data=root.userData,t=(Date.now()-start)/850;
    let group=data.logixyHearts;
    if(t>=1||t<0){
        if(group)root.remove(group);
        delete data.logixyHearts;
        delete data.logixyLoveAt;
        return;
    }
    if(!group){
        if(!logixyHeartMaterial){
            const canvas=typeof OffscreenCanvas!=="undefined"?new OffscreenCanvas(11,10):document.createElement("canvas");
            canvas.width=11;canvas.height=10;
            const ctx=canvas.getContext("2d");
            if(!ctx)return;
            const rows=["..###.###..",".#rrr#rrr#.","#rwwrrrrrr#","#rwrrrrrrr#","#rrrrrrrrr#",".#rrrrrrr#.","..#rrrrr#..","...#rrr#...","....#r#....",".....#....."];
            rows.forEach((row,y)=>[...row].forEach((v,x)=>{
                if(v===".")return;
                ctx.fillStyle=v==="#"?"#86112f":v==="w"?"#ffe2dc":"#ff2343";
                ctx.fillRect(x,y,1,1);
            }));
            const map=new FX.CanvasTexture(canvas);
            map.colorSpace="srgb";map.magFilter=map.minFilter=1003;map.generateMipmaps=false;
            logixyHeartMaterial=new FX.SpriteMaterial({map,alphaTest:.5,toneMapped:false});
        }
        group=data.logixyHearts=new FX.Group();
        for(let i=0;i<7;i++)group.add(new FX.Sprite(logixyHeartMaterial));
        root.add(group);
    }
    const e=root.originalEntity,h=e?.height||1,w=Math.max(.45,e?.width||.6);
    group.children.forEach((p,i)=>{
        const angle=i*2.4,r=w*(.28+.18*(i%3)+.16*t);
        p.position.set(Math.sin(angle)*r,h+.08+(i%4)*.12+.72*t,Math.cos(angle)*r);
        p.scale.setScalar(.24*Math.min(1,.35+8*t,4*(1-t)));
    });
}
function logixyBurning(root,entity){
    if(entity.logixyLoveAt&&Date.now()-entity.logixyLoveAt<850)
        root.userData.logixyLoveAt=entity.logixyLoveAt;
    const flags=entity.metadata?.[0];
    if(typeof flags!=="number")return;
    root.userData.logixyBurning=!!(flags&1);
    const fire=root.userData.logixyFire;
    if(fire&&!(flags&1)){
        root.remove(fire);
        fire.children[0].material.map.dispose();
        fire.children[0].material.dispose();
        delete root.userData.logixyFire;
    }
}
function logixyDeath(root){
    if(root.originalEntity?.type==="player")return false;
    const mesh=root.children.find(c=>c.name==="mesh");
    if(!mesh)return false;
    root.userData.logixyDeath??={start:performance.now(),mesh,z:mesh.rotation.z,
        x:mesh.position.x,y:mesh.position.y};
    return true;
}
function logixyEffects(root,world){
    const data=root.userData,death=data.logixyDeath;
    if(data.logixyLoveAt)logixyHearts(root,data.logixyLoveAt);
    if(!death&&!data.logixyBurning)return;
    const entity=root.originalEntity,w=Math.max(.35,entity.width||.6),h=Math.max(.4,entity.height||1);
    const now=performance.now();
    if(death){
        const age=now-death.start,angle=Math.sqrt(Math.min(1,age/400))*Math.PI/2;
        death.mesh.rotation.z=death.z+angle;
        death.mesh.position.x=death.x+Math.sin(angle)*h*.5;
        death.mesh.position.y=death.y+Math.sin(angle)*w*.45;
        if(age>680){
            if(!death.cloud){
                const cloud=death.cloud=new FX.Group(),mat=new FX.SpriteMaterial({
                    color:0xeeeeee,transparent:true,depthWrite:false});
                for(let i=0;i<16;i++)cloud.add(new FX.Sprite(mat));
                root.add(cloud);
            }
            const t=Math.min(1,(age-680)/300);
            death.cloud.children[0].material.opacity=.85*(1-t*t);
            death.cloud.children.forEach((p,i)=>{
                const a=i*2.4,r=(.2+t*.6)*Math.max(w,h*.55);
                p.position.set(Math.sin(a)*r,w*.3+t*.55+(i%5)*.11,Math.cos(a)*r);
                p.scale.setScalar((.08+(i%4)*.045)*(1+t*.4));
            });
        }
    }
    if(!data.logixyBurning)return;
    let fire=data.logixyFire;
    if(!fire){
        const res=world.resourcesManager?.currentResources,assets=res?.blockAnimationAssets;
        const anim=assets?.animations?.latest?.fire_0,atlas=res?.blocksAtlasJson;
        const tile=atlas?.textures?.fire_0,animated=anim?.frames?.length&&assets.framesImage;
        const img=animated||res?.blocksAtlasImage;
        if(!img||(!animated&&!tile))return;
        const size=animated?anim.frameWidth:atlas.tileSize;
        const count=animated?anim.frameCount:1;
        const canvas=typeof OffscreenCanvas!=="undefined"?new OffscreenCanvas(size,size*count):document.createElement("canvas");
        canvas.width=size;canvas.height=size*count;
        const ctx=canvas.getContext("2d");
        if(!ctx)return;
        ctx.drawImage(img,animated?anim.x:tile.u*img.width,animated?anim.y:tile.v*img.height,
            size,size*count,0,0,size,size*count);
        const map=new FX.CanvasTexture(canvas);
        map.colorSpace="srgb";map.magFilter=map.minFilter=1003;map.generateMipmaps=false;
        map.repeat.y=1/count;
        const mat=new FX.SpriteMaterial({map,alphaTest:.1,transparent:true,depthWrite:false});
        fire=data.logixyFire=new FX.Group();
        fire.name="logixy_fire";
        fire.userData.frames=animated?anim.frames:null;
        const width=Math.max(w*1.35,h*.52);
        for(let i=0;i<Math.min(8,Math.ceil(h/width*1.65));i++){
            const layer=new FX.Sprite(mat),scale=width*Math.pow(.91,i);
            layer.scale.set(scale,scale,1);
            layer.position.y=scale*.5+i*width*.43;
            fire.add(layer);
        }
        root.add(fire);
    }
    const frames=fire.userData.frames,map=fire.children[0].material.map;
    if(frames)map.offset.y=1-(frames[Math.floor(now/50)%frames.length].index+1)*map.repeat.y;
    const yaw=world.cameraShake.getBaseRotation().yaw;
    fire.rotation.y=yaw-root.rotation.y;
    for(let i=0;i<fire.children.length;i++)fire.children[i].position.z=w*.57-i*.04;
}
'''


def render(source, worker):
    # The 50ms timer often fires just before the fixed-step boundary.
    # Carry the negative remainder forward so early ticks never accumulate.
    source = once(source, 'tu>=eG&&(tickPhysics(m)',
        'tu>=eG-Math.min(.004,eG*.08)&&(tickPhysics(m)')
    # XR camera offsets must never mutate the player's physics vector.
    source = once(source, 'this.renderer.xr.isPresenting&&(m.y-=this.camera.position.y)',
        'this.renderer.xr.isPresenting&&(m={x:m.x,y:m.y-this.camera.position.y,z:m.z})')
    worker = once(worker, 'this.renderer.xr.isPresenting&&(t.y-=this.camera.position.y)',
        'this.renderer.xr.isPresenting&&(t={x:t.x,y:t.y-this.camera.position.y,z:t.z})')
    # The browser opens merchant containers directly (also on touch), without
    # bot.openVillager. Keep the server offers with the matching window.
    offers = '''function logixyOffers(packet){
        const w=m.currentWindow;
        if(!w||packet.windowId!==w.id||w.type!=="minecraft:merchant")return;
        w.logixyOffers=packet.trades.map(t=>{
            const first=eo.fromNotch(t.inputItem1);
            const demand=Math.max(0,Math.floor(first.count*t.demand*t.priceMultiplier));
            first.count=Math.max(1,Math.min(first.stackSize,first.count+demand+t.specialPrice));
            return {inputItem1:first,inputItem2:t.inputItem2?eo.fromNotch(t.inputItem2):null,
                outputItem:eo.fromNotch(t.outputItem),uses:t.nbTradeUses,maxUses:t.maximumNbTradeUses,
                disabled:t.tradeDisabled||t.nbTradeUses>=t.maximumNbTradeUses};
        });
        m.emit("logixyOffers",w);
    }'''
    source = once(source, 'function prepareWindow(x){', offers+'m._client.on("trade_list",logixyOffers);function prepareWindow(x){')
    source = once(source, 'eO="villager"===eh,', 'eO="villager"===ex.name,')
    source = once(source, 'heldItem:ec(S.selectedItem)};return Object.keys(em)',
        '''heldItem:ec(S.selectedItem)};
        if(S.logixyOffers)$.trades=S.logixyOffers.map(t=>({...t,inputItem1:ec(t.inputItem1),
            inputItem2:ec(t.inputItem2),outputItem:ec(t.outputItem)}));
        return Object.keys(em)''')
    for action in ('on','off'):
        hook='m.'+action+'("windowOpen",onWindowOpenInternal)'
        source = once(source, hook, hook+',!eu&&m.'+action+'("logixyOffers",scheduleSlotUpdate)')
    # Select an offer only. The player takes the result from the normal output slot.
    source = once(source, 'if(Q=!1,!(m.trade&&isVillagerWindow(B)))',
        '''if(B.logixyOffers){
            const index=x.tradeIndex,offer=B.logixyOffers[index];
            if(Number.isInteger(index)&&offer&&!offer.disabled&&B.id===x.logixyWindowId){
                m._client.write("select_trade",{slot:index});
            }
            return[2];
        }
        if(Q=!1,!(m.trade&&isVillagerWindow(B)))''')
    source = once(source, 'ei(),ea({type:"trade",tradeIndex:C})',
        'if(!x.disabled){ei();ea({type:"trade",tradeIndex:C,logixyWindowId:m.windowId})}')
    source = once(source, 'TradeRow,{trade:m,index:x,selected:et===x',
        'TradeRow,{trade:m,windowId:windowId,index:x,selected:et===x')
    source = once(source, 'function VillagerTradeList(){var m,x=(0,Q.p)().windowState,',
        'function VillagerTradeList(){var m,x=(0,Q.p)().windowState,windowId=x?.windowId,')
    source = once(source, 'else if("minecraft:merchant"===x.type){let S=[];',
        'else if("minecraft:merchant"===x.type&&x.selectedTrade){let S=[];')
    # The 512x256 merchant atlas at width 276 has auto height 138.
    # Keep object-fit:none and expose the full 276x166 top-left crop.
    source=once(source,'ep={display:"block",width:ef,imageRendering:',
        'ep={display:"block",width:ef,height:ei.name==="villager"?em:void 0,imageRendering:')
    # villager2.png: offers x=5..92, y=18..157; scrollbar x=94..99.
    # Inset seven 19px rows inside the 140px panel. Leave space for count shadows.
    start=source.index('function TradeRow(m){')
    end=source.index('},93545:function',start)
    rows=source[start:end]
    for old,new in [
        ('left:4*C,top:18*C,width:100*C,maxHeight:130*C,overflowY:"auto",display:"flex",flexDirection:"column",gap:C,scrollbarWidth:"thin"',
         'left:5*C,top:21*C,width:95*C,height:133*C,boxSizing:"border-box",margin:0,padding:0,overflowY:"auto",overflowX:"hidden",overscrollBehavior:"contain",touchAction:"pan-y",scrollbarWidth:"thin",scrollbarColor:"#bcbcbc #555",scrollSnapType:"y mandatory"'),
        ('display:"flex",alignItems:"center",gap:2*er,padding:"".concat(2*er,"px")',
         'display:"grid",alignItems:"center",justifyItems:"center",gridTemplateColumns:"22% 22% 12% 22% 22%",gridTemplateRows:"minmax(0,1fr)",height:19*er,margin:0,maxWidth:88*er,scrollSnapAlign:"start",padding:0'),
        ('ec=16*er;', 'ec=15*er;'),
        ('color:"#aaaaaa",fontSize:8*er','gridColumn:3,color:x.disabled?"#ff7777":"#eeeeee",fontSize:8*er,lineHeight:1'),
        ('marginLeft:"auto",fontSize:6*er','fontFamily:"monospace",fontSize:5*er,lineHeight:1'),
    ]:
        rows=once(rows,old,new)
    source=source[:start]+rows+source[end:]
    # Classic broadcasts status 18 when an animal enters love mode or breeds.
    hook = '31===x.entityStatus&&isFishingBobberEntity(C)'
    source = once(source, hook, 'if(x.entityStatus===18&&C.position){C.logixyLoveAt=Date.now();m.emit("entityUpdate",C)}'+hook)
    source = once(source, 'function metadataAsArray(m){',
                  'const FX=C(92191);'+MOB_EFFECTS+'function metadataAsArray(m){')
    worker = once(worker, 'function sMe(r){',
                  'const logixyFX={Group:gt,Sprite:mi,SpriteMaterial:ts,CanvasTexture:zn};'
                  +MOB_EFFECTS.replace('FX.', 'logixyFX.')+'function sMe(r){')
    source = once(source, 'if(m.delete){if(!O)return;', 'if(m.delete){if(!O||m.logixyDeath&&logixyDeath(O))return;')
    worker = once(worker, 'if(e.delete){if(!i)return;', 'if(e.delete){if(!i||e.logixyDeath&&logixyDeath(i))return;')
    source = once(source, 'this.updateEntityEquipment(O,m);', 'logixyBurning(O,m);this.updateEntityEquipment(O,m);')
    worker = once(worker, 'this.updateEntityEquipment(i,e);', 'logixyBurning(i,e);this.updateEntityEquipment(i,e);')
    source = once(source, 'ei.visible&&!er&&this.syncArmorPositions(ei)',
                  'ei.visible&&!er&&(this.syncArmorPositions(ei),logixyEffects(ei,this.worldRenderer))')
    worker = once(worker, 's.visible&&!o&&this.syncArmorPositions(s)',
                  's.visible&&!o&&(this.syncArmorPositions(s),logixyEffects(s,this.worldRenderer))')
    bed = '''function logixyBedModel(data,resources){
        if(!data?.modelName?.endsWith("_bed_head")||!data.resolvedModel?.elements)return data;
        const models=resources?.blockstatesModels?.models?.latest;
        const foot=models?.[data.modelName.replace(/^minecraft:/,"").replace(/_head$/,"_foot")];
        const template=models?.["block/template_bed_foot"];
        if(!foot?.textures||!template?.elements)return data;
        const textures={...template.textures,...foot.textures};
        const offset=(elements,z)=>elements.map(el=>{
            const shift=([x,y,v])=>[x,y,v+z];
            const faces={};
            for(const [side,f] of Object.entries(el.faces)){
                faces[side]={...f,texture:f.texture.startsWith("#")?textures[f.texture.slice(1)]:f.texture};
            }
            return {...el,faces,from:shift(el.from),to:shift(el.to)};
        });
        const elements=[...offset(data.resolvedModel.elements,-8),...offset(template.elements,8)];
        return {...data,resolvedModel:{...data.resolvedModel,elements}};
    }'''
    source = once(source, 'var B=this.worldRenderer.getItemRenderData(m,x);',
                  bed+'var B=logixyBedModel(this.worldRenderer.getItemRenderData(m,x),this.worldRenderer.resourcesManager.currentResources);')
    worker = once(worker, 'let s=this.worldRenderer.getItemRenderData(e,t);',
                  bed+'let s=logixyBedModel(this.worldRenderer.getItemRenderData(e,t),this.worldRenderer.resourcesManager.currentResources);')
    # Local player models are independent of the first-person hand. The first
    # entity event can precede playerState synchronization in the worker.
    own = '''function logixyModelSkin(renderer,entity,fallback){
        const url=entity.username?"/lc/getSkin.php?type=skin&user="+encodeURIComponent(entity.username)
            :renderer.worldRenderer.playerStateReactive.playerSkin;
        const skin=url||fallback;
        if(renderer.playerEntity.userData.logixySkin===skin)return;
        renderer.playerEntity.userData.logixySkin=skin;
        renderer.updatePlayerSkin(entity.id,entity.username,entity.uuid,skin);
    }'''
    # Remote players have a separate spawn path. Supply the site URL directly
    # so the native loader records this entity as loaded without a UUID lookup.
    own += '''function logixyRemoteSkin(player,fallback){
        return player.username?"/lc/getSkin.php?type=skin&user="+encodeURIComponent(player.username):fallback;
    }'''
    source = once(source, 'this.updatePlayerSkin(m.id,m.username,(null==x?void 0:x.texture)?m.uuid:void 0,(null==x?void 0:x.texture)||eO.kG)',
                  'this.updatePlayerSkin(m.id,m.username,m.uuid,logixyRemoteSkin(m,eO.kG))')
    worker = once(worker, 'this.updatePlayerSkin(e.id,e.username,t?.texture?e.uuid:void 0,t?.texture||Ts)',
                  'this.updatePlayerSkin(e.id,e.username,e.uuid,logixyRemoteSkin(e,Ts))')
    source = once(source, 'function metadataAsArray(m){', own+'function metadataAsArray(m){')
    # Ordinary Minecraft skins also contain pixels in the custom ear region.
    source = once(source, 'Q.worldRenderer.worldRendererConfig.renderEars||"deadmau5"===x','"deadmau5"===x')
    worker = once(worker, 'this.worldRenderer.worldRendererConfig.renderEars||t==="deadmau5"','t==="deadmau5"')
    worker = once(worker, 'function sMe(r){', own+'function sMe(r){')
    source = once(source, ',this.updatePlayerSkin(m.id,m.username,null!=(x=m.uuid)?x:void 0,eO.kG)}this.playerEntity.originalEntity=',
                  '}logixyModelSkin(this,m,eO.kG);this.playerEntity.originalEntity=')
    worker = once(worker, ',this.updatePlayerSkin(e.id,e.username,e.uuid??void 0,Ts)}this.playerEntity.originalEntity=',
                  '}logixyModelSkin(this,e,Ts);this.playerEntity.originalEntity=')
    source = once(source, 'if(ec==="potion"||', 'if(ec==="lily_pad"||ec.startsWith("leather_")||ec==="potion"||')
    source = once(source, 'LogixyPotions?.model(ec,m,en.itemsAtlasImage)', 'LogixyPotions?.model(ec,m,ec==="lily_pad"?en.blocksAtlasImage:en.itemsAtlasImage)')
    dye = '''function logixyDye(item,legacy){
        const value=item.components?.find?.(c=>c.type==="dyed_color"||c.type==="minecraft:dyed_color")?.data;
        return (value?.rgb??value??legacy??0xa06540)&0xffffff;
    }'''
    source = once(source, 'function addArmorModel(m,x,C,S){', dye+'function addArmorModel(m,x,C,S){')
    worker = once(worker, 'function y6(r,e,t,n,i=1,s=!1){', dye+'function y6(r,e,t,n,i=1,s=!1){')
    source = once(source, 'ek?ey.color.setRGB((ek>>16&255)/255,(ek>>8&255)/255,(255&ek)/255):ey.color.setHex(0xb56d51)',
                  'ey.color.setHex(logixyDye(S,ek))')
    worker = once(worker, 'if(v){let y=v>>16&255,b=v>>8&255,_=v&255;g.color.setRGB(y/255,b/255,_/255)}else g.color.setHex(11890001);',
                  'g.color.setHex(logixyDye(n,v));')
    source = once(source, 'var ed=Q[0];if(!ec)', 'var ed=Q[0];if(ed!=="leather")x.children.find(o=>o.name==="geometry_armor_"+C+"_overlay")?.removeFromParent();if(!ec)')
    worker = once(worker, 'let c=o[0];if(!a){let v=`${c}_layer_', 'let c=o[0];if(c!=="leather")e.children.find(o=>o.name==="geometry_armor_"+t+"_overlay")?.removeFromParent();if(!a){let v=`${c}_layer_')
    # Old built-in texture table predates copper. Keep resource pack priority.
    copper = '''function logixyArmorTexture(key){
        if(key==="copper_layer_1")return "/webplay/client/textures/entity/equipment/humanoid/copper.png";
        if(key==="copper_layer_2")return "/webplay/client/textures/entity/equipment/humanoid_leggings/copper.png";
    }'''
    source = once(source, 'function addArmorModel(m,x,C,S){', copper+'function addArmorModel(m,x,C,S){')
    worker = once(worker, 'function y6(r,e,t,n,i=1,s=!1){', copper+'function y6(r,e,t,n,i=1,s=!1){')
    source = once(source, ':e3.hj[ep]', ':e3.hj[ep]??logixyArmorTexture(ep)')
    worker = once(worker, '??tMe[v]', '??tMe[v]??logixyArmorTexture(v)')
    # Remove both leather layers, even when they are adjacent in children.
    source = once(source, 'function removeArmorModel(m,x){var C=!0,S=!1,B=void 0;try{for(var O,Q=m.children[Symbol.iterator]()',
                  'function removeArmorModel(m,x){var C=!0,S=!1,B=void 0;try{for(var O,Q=m.children.slice()[Symbol.iterator]()')
    worker = once(worker, 'function cO(r,e){for(let t of r.children)', 'function cO(r,e){for(let t of r.children.slice())')
    # Keep the native cat bones and material. Resolve the 26.1 variant using
    # the bundled registry (order checked against Classic via ViaBackwards).
    cat = '''function logixyCat(mesh,entity,registry,load){
        if(!mesh||entity.name!=="cat")return;
        const id=entity.metadata?.[20]??0;
        const key=registry.loginPacket?.dimensionCodec?.["minecraft:cat_variant"]?.entries?.[id]?.key;
        if(!/^minecraft:[a-z_]+$/.test(key)||mesh.userData.logixyCoat===key)return;
        const body=mesh.getObjectByName("body");
        if(!body?.material)return;
        const map=load("/webplay/client/textures/entity/cat/cat_"+key.slice(10)+".png");
        const previous=mesh.userData.logixyCoat;
        const old=body.material.map;
        body.material.map=map;
        body.material.needsUpdate=true;
        mesh.userData.logixyCoat=key;
        if(previous)old?.dispose();
    }'''
    source = once(source, 'function metadataAsArray(m){', cat+'function metadataAsArray(m){')
    worker = once(worker, 'function sMe(r){', cat+'function sMe(r){')
    source = once(source, 'this.updateEntityEquipment(O,m);', 'this.updateEntityEquipment(O,m);logixyCat(ec,m,this.mcData,e2.Zj);')
    worker = once(worker, 'this.updateEntityEquipment(i,e);', 'this.updateEntityEquipment(i,e);logixyCat(o,e,this.mcData,om);')
    # Vanilla right sleeve is 16 texels below the arm on a normalized 64x64 skin.
    sleeve = '''function logixySleeve(arm){
        const layer=arm.clone();
        layer.geometry=arm.geometry.clone();
        const uv=layer.geometry.attributes.uv;
        for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)-.25);
        layer.geometry.computeBoundingBox();
        const box=layer.geometry.boundingBox;
        for(const axis of ["x","y","z"]){
            const factor=1+(.5/16)/(box.max[axis]-box.min[axis]);
            layer.scale[axis]=factor;
            layer.position[axis]=(1-factor)*(box.max[axis]+box.min[axis])/2;
        }
        layer.material=arm.material.clone();
        layer.material.transparent=true;
        layer.material.alphaTest=.01;
        arm.add(layer);
    }'''
    source = once(source, 'function createVanillaCubeGeometry(', sleeve+'function createVanillaCubeGeometry(')
    worker = once(worker, 'function Bet(r,e,t,n,i,s,o,a,l,c,u=!1){', sleeve+'function Bet(r,e,t,n,i,s,o,a,l,c,u=!1){')
    source = once(source, 'ea=new en.K(O,er),(es=new ei.Z).add(ea)', 'ea=new en.K(O,er),logixySleeve(ea),(es=new ei.Z).add(ea)')
    worker = once(worker, 'let a=new He(s,o),l=new gt;return l.add(a),l', 'let a=new He(s,o),l=new gt;logixySleeve(a);return l.add(a),l')
    return source, worker
