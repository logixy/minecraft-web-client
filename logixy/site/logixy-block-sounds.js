// Audio-only fallback for the pinned 26.1 client. Never changes blocks or packets.
(function (root, factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixyBlockSounds=api; api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    var observers=new WeakMap(), installations=new WeakMap();
    function observe(map, listener) {
        if (!map || typeof map.getSoundUrl!=='function') return null;
        var entry=observers.get(map);
        if (!entry) {
            var original=map.getSoundUrl;
            entry={original:original,listeners:new Set()};
            entry.wrapper=function (name) {
                entry.listeners.forEach(function (notify) { notify(name); });
                return original.apply(this,arguments);
            };
            observers.set(map,entry);
            map.getSoundUrl=entry.wrapper;
        }
        entry.listeners.add(listener);
        return {
            resolve:function (name, volume) { return entry.original.call(map,name,volume); },
            stop:function () {
                entry.listeners.delete(listener);
                if (!entry.listeners.size) {
                    if (map.getSoundUrl===entry.wrapper) map.getSoundUrl=entry.original;
                    observers.delete(map);
                }
            }
        };
    }
    function samePosition(a, b) {
        return a && b && a.x===b.x && a.y===b.y && a.z===b.z;
    }
    function attach(win, bot, timing) {
        timing=timing || {};
        var now=timing.now || Date.now;
        var later=timing.setTimeout || win.setTimeout.bind(win);
        var cancel=timing.clearTimeout || win.clearTimeout.bind(win);
        var active=null, closed=false, map=null, observation=null, generation=0;
        var requested=new Map(), tasks=new Set(), loads=new Map(), listeners=[];
        var clicks=new Map(), client=bot._client, drops=[], placements=[], prediction=null;
        var faces=[[0,-1,0],[0,1,0],[0,0,-1],[0,0,1],[-1,0,0],[1,0,0]];
        function system() {
            return win.appViewer && win.appViewer.backend && win.appViewer.backend.soundSystem;
        }
        function remember(name) {
            if (typeof name!=='string' || !/\.(break|hit|place|open|close|pickup|drop_contents)$/.test(name)) return;
            // Conservatively suppress equal native/server requests even if another block
            // of the same material made them. No coordinates or chat leave this closure.
            if (requested.size>=64) requested.clear();
            requested.set(name,now());
        }
        function refresh() {
            if (closed) return;
            if (map!==win.soundMap) {
                if (observation) observation.stop();
                map=win.soundMap;
                observation=observe(map,remember);
                requested.clear();
            }
            // The pinned digging plugin removes ALL completion/abort listeners on death.
            // Restore just our own callbacks; never remove or replace native listeners.
            ['diggingCompleted','diggingAborted'].forEach(function (name) {
                var handler=name==='diggingCompleted'?complete:abort;
                if (typeof bot.listeners==='function' && !bot.listeners(name).includes(handler)) bot.on(name,handler);
            });
        }
        function permitted(name) {
            var options=win.options || win.settings;
            // Fail closed until the real client settings are available.
            return options && Number.isFinite(options.volume) && options.volume>0 &&
                !(Array.isArray(options.mutedSounds) && options.mutedSounds.includes(name)) &&
                (!bot.game || bot.game.gameMode!=='spectator');
        }
        function nativeRequested(name, since) {
            var time=requested.get(name);
            return time!=null && time>=since;
        }
        function schedule(target, name, volume, since, completion) {
            var epoch=generation, id=later(function () {
                tasks.delete(id);
                if (!completion) target.timer=null;
                refresh();
                var currentMap=map, resolver=observation;
                if (closed || epoch!==generation || !resolver || !permitted(name) ||
                    (!completion && active!==target) || nativeRequested(name,since)) return;
                // Bypass only our observer so that our request is not mistaken for native
                // playback. Preserve the native resolver, variants, resource packs and gain.
                function valid() {
                    return !closed && epoch===generation && map===currentMap && win.soundMap===currentMap &&
                        permitted(name) && (completion || active===target) && !nativeRequested(name,since);
                }
                Promise.resolve().then(function () { return resolver.resolve(name,volume); }).then(function (asset) {
                    if (!asset || !asset.url || !valid()) return;
                    var audio=system(), result;
                    if (audio && typeof audio.playSound==='function') {
                        result=audio.playSound(target.position,asset.url,asset.volume,target.pitch || 1,
                            asset.timeout==null?(win.options || win.settings).remoteSoundsLoadTimeout:asset.timeout,
                            asset.attenuationDistance);
                    } else if (typeof win.loadSound==='function' && typeof win.playSound==='function') {
                        // Worker rendering exposes no spatial soundSystem. The client's
                        // playSound is cache-only: load/decode first, then recheck lifecycle
                        // and mute state without resuming audio or bypassing autoplay.
                        var started=now(), timeout=asset.timeout==null?
                            (win.options || win.settings).remoteSoundsLoadTimeout:asset.timeout;
                        if (!loads.has(asset.url)) {
                            if (loads.size>=64) loads.delete(loads.keys().next().value);
                            var loading=Promise.resolve().then(function () { return win.loadSound(asset.url); });
                            loads.set(asset.url,loading);
                            loading.catch(function () { loads.delete(asset.url); });
                        }
                        result=loads.get(asset.url).then(function () {
                            if (valid() && now()-started<=(Number.isFinite(timeout)?timeout:500)) {
                                return win.playSound(asset.url,asset.volume);
                            }
                        });
                    }
                    return result;
                }).catch(function () {}); // Missing/blocked audio must never interrupt mining.
            },name.endsWith('.place')?20:80);
            tasks.add(id);
            return id;
        }
        function positionKey(p) { return p.x+','+p.y+','+p.z; }
        function isItem(entity) {
            return entity?.name==='item' || entity?.name==='item_stack' ||
                (entity?.entityType!=null && entity.entityType===bot.registry?.entitiesByName?.item?.id);
        }
        function collected(player,item) {
            if (player?.id==null || player.id!==bot.entity?.id || !isItem(item) || !player.position) return;
            var p=player.position;
            schedule({position:{x:p.x,y:p.y,z:p.z},pitch:2},'entity.item.pickup',0.25,now()-100,true);
        }
        function spawned(entity) {
            if (!drops.length || !isItem(entity) || !entity.position) return;
            var p=entity.position, t=now();
            drops=drops.filter(d=>t-d.time<=2000);
            var index=drops.findIndex(d=>Math.hypot(p.x-d.x,p.z-d.z)<=1.5 && Math.abs(p.y-d.y)<=2);
            if (index<0) return;
            drops.splice(index,1);
            schedule({position:{x:p.x,y:p.y,z:p.z}},'item.bundle.drop_contents',0.35,t-100,true);
        }
        function clicked(name, packet) {
            // Q / drop stack, inventory throw, or cursor stack outside a window.
            if ((name==='block_dig' && (packet?.status===3 || packet?.status===4) && bot.heldItem) ||
                (name==='window_click' && ((packet?.mode===4 && packet.slot>=0) ||
                    (packet?.mode===0 && packet.slot===-999 && (packet.mouseButton===0 || packet.mouseButton===1))))) {
                var p=bot.entity?.position;
                if (p) {
                    if (drops.length>=16) drops.shift();
                    drops.push({x:p.x,y:p.y,z:p.z,time:now()});
                }
                return;
            }
            if (name!=='block_place' || !packet?.location) return;
            if (clicks.size>=16) clicks.delete(clicks.keys().next().value);
            clicks.set(positionKey(packet.location),now());
            var item=packet.hand===1?bot.inventory?.slots?.[45]:bot.heldItem;
            var face=faces[packet.direction], p=packet.location;
            if (!face || !item || !bot.registry?.blocksByName?.[item.name]) return;
            var target={x:p.x+face[0],y:p.y+face[1],z:p.z+face[2]};
            var predicted=packet.hand!==1 && prediction && samePosition(prediction.base,p) &&
                samePosition(prediction.target,target) && now()-prediction.time<100;
            if (predicted) prediction=null;
            if (placements.length>=16) placements.shift();
            placements.push({base:p,target:target,name:item.name,time:now(),predicted:!!predicted});
        }
        function predictedPlacement(block, face) {
            // The mouse plugin predicts BEFORE writing block_place. Its subsequent
            // server update can therefore have identical old and new states.
            var p=block?.position;
            if (p && face) prediction={base:p,time:now(),target:{x:p.x+face.x,y:p.y+face.y,z:p.z+face.z}};
        }
        function placementSound(name) {
            var group='stone';
            if (/glass/.test(name)) group='glass';
            else if (/_bed$|_carpet$/.test(name)) group='wool';
            else if (/^cherry_/.test(name)) group='cherry_wood';
            else if (/^(crimson|warped)_/.test(name)) group='nether_wood';
            else if (/^bamboo_/.test(name)) group='bamboo_wood';
            else if (/copper/.test(name)) group='copper';
            else if (/^iron_/.test(name)) group='metal';
            else if (bot.registry.blocksByName[name]?.material==='mineable/axe' || /torch$/.test(name)) group='wood';
            return map?.getBlockSound?.(name,'place','block.'+group+'.place');
        }
        function placed(before, after) {
            if (!placements.length || !after?.position || !before) return;
            var p=after.position, t=now();
            while (placements.length && t-placements[0].time>2000) placements.shift();
            for (var i=0;i<placements.length;i++) {
                var request=placements[i], adjacent=samePosition(p,request.target);
                if (!adjacent && !samePosition(p,request.base)) continue;
                if (after.name.replace(/(^|_)wall_(torch|sign|banner|hanging_sign)$/,'$1$2')!==request.name) continue;
                if (before.name===after.name && !(adjacent && request.predicted)) {
                    if (!after.name.endsWith('_slab') || before.getProperties?.().type==='double' ||
                        after.getProperties?.().type!=='double') continue;
                }
                // Consume once: Paper may acknowledge both hands and send a
                // further chunk update for the same block (or the other door half).
                placements.splice(i,1);
                var sound=placementSound(after.name);
                if (sound) schedule({position:{x:p.x+.5,y:p.y+.5,z:p.z+.5},pitch:.8},sound,1,t-80,true);
                return;
            }
        }
        function doorChanged(before, after) {
            if (!clicks.size || !after?.position || before?.name!==after.name ||
                !/_(?:door|trapdoor|fence_gate)$/.test(after.name) || after.name.startsWith('iron_')) return;
            // Only the clicked half consumes the interaction. The second half
            // also receives an update, but must not play another sound.
            var p=after.position, key=positionKey(p), time=clicks.get(key);
            if (time==null || now()-time>2000) return;
            var old=before.getProperties?.(), next=after.getProperties?.();
            if (typeof old?.open!=='boolean' || typeof next?.open!=='boolean' ||
                old.open===next.open || old.powered!==next.powered) return;
            clicks.delete(key);
            var kind=after.name.match(/_(door|trapdoor|fence_gate)$/)[1];
            var wood=after.name.split('_')[0];
            var material=after.name.includes('copper_')?'copper_':
                wood==='cherry'||wood==='bamboo'?wood+'_wood_':
                wood==='crimson'||wood==='warped'?'nether_wood_':
                kind==='fence_gate'?'':'wooden_';
            var sound='block.'+material+kind+(next.open?'.open':'.close');
            schedule({position:{x:p.x+.5,y:p.y+.5,z:p.z+.5}},sound,1,now()-100,true);
        }
        function start(block) {
            abort();
            refresh();
            if (!block || typeof block.name!=='string' || /^(air|cave_air|void_air)$/.test(block.name) ||
                !block.position || !map || typeof map.getBreakSound!=='function') return;
            var position=block.position;
            if (![position.x,position.y,position.z].every(Number.isFinite)) return;
            var sound=map.getBreakSound(block.name);
            if (typeof sound!=='string' || !/\.break$/.test(sound)) return;
            active={position:{x:position.x,y:position.y,z:position.z},sound:sound,
                started:now(),lastHit:-Infinity,timer:null};
        }
        function progress(block, stage) {
            if (!active || !block || !samePosition(active.position,block.position) ||
                !Number.isInteger(stage) || stage<0 || stage>9 ||
                active.timer!=null || now()-active.lastHit<200) return;
            active.lastHit=now();
            // Native code has no progress audio hook. Hit sounds are distinct from the
            // completion's break sound; do not substitute a break sound if hit is absent.
            active.timer=schedule(active,active.sound.replace(/\.break$/,'.hit'),0.25,now()-80,false);
        }
        function complete(block) {
            if (!active || !block || !samePosition(active.position,block.position)) return;
            var target=active;
            abort();
            // Native completion and server sound handlers request their sound during
            // this event turn. Delay and observe those requests rather than double-play.
            schedule(target,target.sound,0.6,target.started-80,true);
        }
        function abort() {
            if (active && active.timer!=null) {
                cancel(active.timer);
                tasks.delete(active.timer);
            }
            active=null;
        }
        function reset() {
            generation++;
            abort();
            tasks.forEach(cancel);
            tasks.clear();
            clicks.clear();
            placements.length=0;
            prediction=null;
            drops.length=0;
            requested.clear();
            refresh();
        }
        function listen(name, handler) {
            bot.on(name,handler);
            listeners.push([name,handler]);
        }
        function stop() {
            if (closed) return;
            closed=true;
            reset();
            listeners.forEach(function (entry) { bot.removeListener(entry[0],entry[1]); });
            client?.removeListener?.('writePacket',clicked);
            if (observation) observation.stop();
        }
        client?.on?.('writePacket',clicked);
        listen('playerCollect',collected);
        listen('entitySpawn',spawned);
        listen('blockUpdate',doorChanged);
        listen('mouseBlockPlaced',predictedPlacement);
        listen('blockUpdate',placed);
        listen('startDigging',start);
        listen('blockBreakProgressStage',progress);
        listen('diggingCompleted',complete);
        listen('diggingAborted',abort);
        listen('death',reset);
        listen('respawn',reset);
        listen('end',stop);
        refresh();
        return {refresh:refresh,stop:stop};
    }
    function install(win) {
        if (installations.has(win)) return installations.get(win);
        var bot=null, hook=null, stopped=false;
        function refresh() {
            if (stopped) return;
            if (bot!==win.bot) {
                if (hook) hook.stop();
                bot=win.bot;
                hook=null;
            }
            if (!hook && bot && bot.version==='26.1' && typeof bot.on==='function') hook=attach(win,bot);
            if (hook) hook.refresh();
        }
        var timer=win.setInterval(refresh,250);
        var control={stop:function () {
            if (stopped) return;
            stopped=true;
            win.clearInterval(timer);
            if (hook) hook.stop();
            win.removeEventListener('pagehide',control.stop);
            installations.delete(win);
        }};
        installations.set(win,control);
        win.addEventListener('pagehide',control.stop);
        refresh();
        return control;
    }
    return {attach:attach,install:install};
});
