"""Use the 26.1 packet handlers in place of the mismatched upstream listeners."""
from hashlib import sha256

def generate(root,shared):
    source=(root/shared).read_text()
    # Hold a destination with a selected stack: take, right-click, return.
    # A stack already on the cursor needs only the right click.
    for old,new in [
        ('if(el&&!e_&&!ed){var C=x.clientX,S=x.clientY;', '''if(!ed&&!ey&&!eb&&!eh&&ea>=0&&
            (e_||(eO!==null&&eO!==ea&&eO>=0))&&m.touches.length===1){
            e6.current=setTimeout(function(){
                e7.current=true;
                const source=e_||eA.getSlot(eO)?.item;
                if(!source||(el&&source.type!==el.type))return;
                const click=(slotIndex,button)=>ew({type:"click",slotIndex,button,mode:"normal"});
                if(!e_)click(eO,"left");
                click(ea,"right");
                if(!e_)click(eO,"left");
            },400);
            return
        }if(el&&!e_&&!ed){var C=x.clientX,S=x.clientY;'''),
        ('[eU,el,e_,ed,e4,ey,ew,ea]', '[eU,el,e_,ed,e4,ey,ew,ea,eO,eb,eh,eA.getSlot]'),
        ('onTouchStart:td,onTouchMove:th,onTouchEnd:tf', 'onTouchStart:td,onTouchMove:th,onTouchEnd:tf,onTouchCancel:e4'),
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected touch slot hook: '+old)
        source=source.replace(old,new)
    # Native mouse targeting uses a generic half-block cube at the predicted
    # feet. Intersect the actual canvas, with eye-space reach and occlusion.
    for old,new in [
        ('let S=m.blockAtCursor(x);x=S?.intersect.distanceTo(m.entity.position)??x;',
         'const artReach=x;let S=m.blockAtCursor(x);x=S?.intersect.distanceTo(m.entity.position)??x;'),
        ('$=null,ea=x;for(let x of Object.values(B)){if(x===m.entity||!x.width',
         '''$=null,ea=x,art=null,artDistance=Math.min(artReach,S?.intersect.distanceTo(Q.pos)??Infinity);
         for(let x of Object.values(B)){
             if(x.name==="painting"){
                 const target=globalThis.LogixyEntityFeatures?.paintingTarget?.(x);
                 if(target){
                     const hit=Q.intersect(target.boxes,target.center);
                     if(hit&&hit.pos.minus(Q.pos).dot(O)>=0){
                         const distance=hit.pos.distanceTo(Q.pos);
                         if(distance<artDistance){art=x;artDistance=distance}
                     }
                     continue;
                 }
             }
             if(x===m.entity||!x.width'''),
        ('(ea=S,$=x)}}return $}', '''(ea=S,$=x)}}if(art&&$){
             const w=$.width/2,hit=Q.intersect([[-w,0,-w,w,$.height,w]],$.position);
             if(hit&&hit.pos.distanceTo(Q.pos)<=artDistance)return $;
         }return art||$}'''),
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected painting target hook: '+old)
        source=source.replace(old,new)
    # Mineflayer sleep() rejects daytime clicks before Paper can set the
    # spawn point or send its action bar reason. Send one normal interaction.
    bed='handle:async(m,x)=>{x.emit("goingToSleep",m),await x.sleep(m)}'
    if source.count(bed)!=1:
        raise ValueError('Unexpected bed mouse handler')
    source=source.replace(bed,'''handle:(m,x)=>{
        if(x.isSleeping)return;
        const hit=m.intersect?.minus(m.position);
        x.activateBlock(m,ee.directionToVector[m.face],hit).catch(error=>x.emit("error",error))
    }''')
    for marker,handler in [
        ('m.time={doDaylightCycle:null,bigTime:null', 'time(m)'),
        ('m._client.on("named_sound_effect",x=>{let C=x.soundName', 'sound(m,S)'),
    ]:
        start='m.exports=function inject(m){'+marker
        if source.count(start)!=1:
            raise ValueError('Unexpected world event handler: '+marker)
        source=source.replace(start,'m.exports=function inject(m){if(m.version==="26.1"&&globalThis.LogixyWorldEvents)'
                              'return globalThis.LogixyWorldEvents.'+handler+';'+marker)
    rain='function inject(m){function setRaining(x){m.isRaining!==x'
    if source.count(rain)!=1:
        raise ValueError('Unexpected weather handler')
    source=source.replace(rain,'function inject(m){if(m.version==="26.1"&&globalThis.LogixyWorldEvents?.weather)'
                          'return globalThis.LogixyWorldEvents.weather(m);function setRaining(x){m.isRaining!==x')
    # Paper cancels an active use on another use-on-block, even from the
    # opposite hand. Keep the first block interaction and native release.
    start='updatePlaceInteract(m){if(m&&shouldOpenBlockGuiInsteadOfPlacePackets'
    end='this.startUsingItem(x,m)}possiblyPlaceOffhand()'
    if source.count(start)!=1 or source.count(end)!=1:
        raise ValueError('Unexpected mouse interaction handler')
    source=source.replace(start,
        'usingContinuousItem(){const n=this.itemBeingUsed?.name;'
        'return this.bot.version==="26.1"&&!!n&&('
        'n==="bow"||n==="crossbow"||'
        'n==="milk_bucket"||n==="potion"||n==="honey_bottle"||'
        '(!n.endsWith("_bucket")&&!!this.bot.registry.foodsByName?.[n]))}'
        'updatePlaceInteract(m){if(this.usingContinuousItem())return;'
        'if(m&&shouldOpenBlockGuiInsteadOfPlacePackets')
    source=source.replace(end,'this.startUsingItem(x,m)}this.usingContinuousItem()||possiblyPlaceOffhand()')
    # A throwing play listener otherwise breaks the deserializer's data callback
    # and can leave the entire entity bundle queued. Preserve lifecycle errors.
    start='let emitPacket=m=>{this.emit("packet",m.data,m.metadata,m.buffer,m.fullBuffer),'
    end='this.emit("raw",m.buffer,m.metadata)};this.deserializer.on("data",'
    if source.count(start)!=1 or source.count(end)!=1:
        raise ValueError('Unexpected packet dispatcher')
    source=source.replace(start,start.replace('=>{','=>{try{'))
    source=source.replace(end,'''this.emit("raw",m.buffer,m.metadata)}
        catch(error){
            const {name,state}=m.metadata;
            if(this.isServer || state!=="play" || this.version!=="26.1" ||
               !/^(?:entity_\\w+|rel_entity_move|spawn_entity|collect|world_particles|sound_effect|update_time|block_change|multi_block_change|set_slot|window_items|set_player_inventory|map_chunk|unload_chunk)$/.test(name))throw error;
            globalThis.logixyGameEventError?.(this,name);
        }};this.deserializer.on("data",''')
    data=source.encode()
    name='./static/js/918.logixy-world-'+sha256(data).hexdigest()[:12]+'.js'
    (root/name).write_bytes(data)
    return name
