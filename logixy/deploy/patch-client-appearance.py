"""Appearance hooks for the pinned 26.1 client, including its Three worker."""


def once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Unexpected appearance hook: ' + old)
    return source.replace(old, new)


def main(source):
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


def render(source, worker):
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
    source = once(source, 'eC?ey.color.setRGB((eC>>16&255)/255,(eC>>8&255)/255,(255&eC)/255):ey.color.setHex(0xb56d51)',
                  'ey.color.setHex(logixyDye(S,eC))')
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
