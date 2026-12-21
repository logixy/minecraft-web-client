// Protocol 775: world clocks and sound holders have their own registries.
(function (root) {
    'use strict';
    const key = name => name?.replace(/^minecraft:/,'');
    function ageOf(value) {
        return Array.isArray(value) ? (BigInt(value[0])<<32n) | BigInt(value[1]>>>0) : BigInt(value);
    }
    function time(bot) {
        const client=bot._client, clocks=Object.create(null), defaults=new Map();
        let names=['overworld','the_end'], age=null, ticks=0;
        const state=bot.time={clocks,doDaylightCycle:null,bigTime:null,time:null,timeOfDay:null,
            day:null,isDay:null,moonPhase:null,bigAge:null,age:null};
        client.on('registry_data',packet=>{
            if (packet.id==='minecraft:world_clock') names=packet.entries.map(e=>key(e.key));
            if (packet.id==='minecraft:dimension_type') {
                for (const entry of packet.entries) {
                    const clock=entry.value?.value?.default_clock?.value;
                    if (typeof clock==='string') defaults.set(key(entry.key),key(clock));
                }
            }
        });
        function publish() {
            const dim=key(bot.game?.dimension);
            const name=defaults.get(dim) || (dim==='the_end'?'the_end':'overworld');
            const clock=clocks[name] || clocks.overworld;
            if (!clock) return;
            const total=clock.totalTicks;
            state.doDaylightCycle=clock.rate!==0;
            state.time=total;state.bigTime=BigInt(total);
            state.timeOfDay=((total%24000)+24000)%24000;
            state.day=Math.floor(total/24000);
            state.isDay=state.timeOfDay<13000;
            state.moonPhase=((state.day%8)+8)%8;
            bot.emit('time');
        }
        function advance(delta) {
            for (const clock of Object.values(clocks)) {
                const fraction=clock.partialTick+clock.rate*delta;
                const whole=Math.floor(fraction);
                clock.totalTicks+=whole;
                clock.partialTick=fraction-whole;
            }
        }
        client.on('update_time',packet=>{
            const next=ageOf(packet.age);
            // Age-only updates correct lost client ticks, not the day itself.
            if (age!==null && next>=age) advance(Number(next-age)-ticks);
            age=next;ticks=0;
            state.bigAge=age;state.age=Number(age);
            for (const entry of packet.clockUpdates || []) {
                const name=names[entry.id],totalTicks=Number(entry.totalTicks);
                if (!name || !Number.isSafeInteger(totalTicks) || !Number.isFinite(entry.rate)) continue;
                clocks[name]={id:entry.id,totalTicks,rate:entry.rate,partialTick:entry.partialTick || 0};
            }
            publish();
        });
        bot.on('physicsTick',()=>{
            if (age===null) return;
            advance(1);
            if (++ticks%10===0) publish();
        });
        bot.on('respawn',publish);
    }
    function jukebox(bot) {
        const client=bot._client,playing=new Map();
        let songs=[];
        let world;
        function changeWorld(packet) {
            world=packet.worldState?.name??packet.worldName??bot.game?.dimension;
            for(const track of playing.values())track.volume();
        }
        function registry(packet) {
            if(packet.id==='minecraft:jukebox_song') songs=packet.entries.map(e=>e.key);
        }
        function stop(id) {
            const track=playing.get(id);
            if(!track)return;
            playing.delete(id);
            clearInterval(track.timer);
            track.audio.onended=track.audio.onerror=null;
            track.audio.pause();
            track.audio.removeAttribute('src');
            track.audio.load();
        }
        function clear() { for(const id of playing.keys())stop(id); }
        function event({effectId,location:p,data}) {
            if(!p||(effectId!==1010&&effectId!==1011))return;
            const origin=world??bot.game?.dimension;
            const id=`${origin}:${p.x},${p.y},${p.z}`;
            stop(id);
            if(effectId===1011||!root.Audio)return;
            // These are zero-based negotiated song IDs, not item or sound IDs.
            const song=songs[data]?.match(/^minecraft:([a-z0-9_]+)$/)?.[1];
            if(!song)return;
            const name='music_disc.'+song;
            const audio=new root.Audio();
            audio.crossOrigin='anonymous';
            const track={audio,volume};
            playing.set(id,track);
            const finish=()=>{if(playing.get(id)===track)stop(id)};
            function volume() {
                // Respawn does not replay event 1010. Keep the song clock running
                // silently until the original world and its jukebox are loaded.
                if(origin!==(world??bot.game?.dimension)){audio.volume=0;return;}
                const pos=bot.entity?.position,settings=root.options||root.settings;
                const dist=pos?Math.hypot(pos.x-p.x-.5,pos.y-p.y-.5,pos.z-p.z-.5):64;
                if(dist>=64){audio.volume=0;return;}
                if(bot.blockAt&&pos.clone){
                    const block=bot.blockAt(pos.clone().set(p.x,p.y,p.z),false);
                    if(!block){audio.volume=0;return;}
                    if(block.name!=='jukebox'||!block.getProperties().has_record){
                        audio.volume=0;
                        if(++track.misses>=5)stop(id);
                        return;
                    }
                    track.misses=0;
                }
                const master=root.appViewer?.backend?.soundSystem?.baseVolume??(settings?.volume||0)/100;
                audio.volume=settings?.mutedSounds?.includes(name)?0:
                    Math.min(1,Math.max(0,master*(1-dist/64)));
            }
            track.misses=0;
            volume();
            track.timer=setInterval(volume,200);
            audio.onended=finish;
            const fallback=`https://assets.mcasset.cloud/26.3/assets/minecraft/sounds/records/${song}.ogg`;
            function start(url) {
                if(playing.get(id)!==track)return;
                audio.onerror=url===fallback?finish:()=>start(fallback);
                audio.src=url;
                audio.play()?.catch(err=>{
                    if(err.name==='NotAllowedError')finish();
                });
            }
            Promise.resolve().then(()=>root.soundMap?.getSoundUrl(name,1))
                .then(asset=>start(asset?.url||fallback),()=>start(fallback));
        }
        client.on('registry_data',registry);
        client.on('world_event',event);
        client.on('login',changeWorld);
        client.on('respawn',changeWorld);
        bot.once('end',()=>{
            clear();
            client.removeListener('registry_data',registry);
            client.removeListener('world_event',event);
            client.removeListener('login',changeWorld);
            client.removeListener('respawn',changeWorld);
        });
    }
    function sound(bot,Vec3) {
        jukebox(bot);
        let lastChickenStep=-Infinity;
        function play(packet,position) {
            if (!position) return;
            const holder=packet.sound;
            // The decoder already removed the wire +1. The client omits the
            // sounds registry from its bundled data, but loads sounds.js.
            const name=key(holder?.data?.soundName || root.soundMap?.soundsIdToName?.[holder?.soundId]);
            if (!name || !/^[a-z0-9_.-]+$/.test(name)) return;
            // A flock sends a separate short tap per bird. Mix it as one
            // quieter footstep stream while preserving position and pitch.
            if (name==='entity.chicken.step') {
                const now=performance.now();
                if (now-lastChickenStep<180) return;
                lastChickenStep=now;
                bot.emit('soundEffectHeard',name,position,packet.volume*.45,packet.pitch);
                return;
            }
            bot.emit('soundEffectHeard',name,position,packet.volume,packet.pitch);
        }
        bot._client.on('sound_effect',p=>play(p,new Vec3(p.x/8,p.y/8,p.z/8)));
        bot._client.on('entity_sound_effect',p=>{
            const entity=bot.entities[p.entityId];
            if (entity?.position) play(p,entity.position.clone());
        });
    }
    function weather(bot) {
        // Classic sends a continuous level on join and throughout transitions.
        // Its discrete start/stop labels can contradict that level.
        function apply(rain,thunder) {
            const changed=bot.isRaining!==(rain>0);
            bot.rainState=rain;
            bot.thunderState=thunder;
            bot.isRaining=rain>0;
            if (changed) bot.emit('rain');
            bot.emit('weatherUpdate');
        }
        bot.isRaining=false;
        bot.rainState=bot.thunderState=0;
        bot._client.on('game_state_change',({reason,gameMode})=>{
            if (!Number.isFinite(gameMode)) return;
            const level=Math.min(1,Math.max(0,gameMode));
            if (reason===7 || reason==='rain_level_change') apply(level,bot.thunderState);
            if (reason===8 || reason==='thunder_level_change') apply(bot.rainState,level);
        });
        let dimension;
        bot.on('game',()=>{
            const next=bot.game?.dimension;
            if (dimension && next!==dimension) apply(0,0);
            dimension=next;
        });
    }
    const api={time,sound,weather};
    if (typeof module==='object' && module.exports) module.exports=api;
    else root.LogixyWorldEvents=api;
})(globalThis);
