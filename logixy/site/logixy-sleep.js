// Pinned 26.1: presentation derived only from incoming server metadata.
// Native camera integration must call eyeHeight(bot, nativeHeight); this helper
// deliberately never rewrites entity metadata, physics dimensions, time or packets.
(function (root, factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixySleep=api;api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    var sessions=new WeakMap();
    function validPosition(value) {
        return value && ['x','y','z'].every(function (key) { return Number.isInteger(value[key]); });
    }
    function createTracker(changed) {
        var pose=null, bed=null, sleeping=false;
        function publish() {
            // Explicit non-sleeping pose wins over an older bed position. A bed
            // position alone is also authoritative when pose was not sent yet.
            var next=pose===2 || pose===null && bed!==null;
            if (next!==sleeping) { sleeping=next;if (changed) changed(next); }
        }
        return {
            metadata:function (entries) {
                var clearedBed=false, sleepingPose=false;
                (entries || []).forEach(function (entry) {
                    if (entry.key===6 && entry.type==='pose' && Number.isInteger(entry.value)) {
                        pose=entry.value;sleepingPose=pose===2;
                    }
                    if (entry.key===14 && entry.type==='optional_block_pos') {
                        bed=validPosition(entry.value)?{x:entry.value.x,y:entry.value.y,z:entry.value.z}:null;
                        clearedBed=bed===null;
                    }
                });
                // Servers can clear sleeping_pos in a separate metadata update.
                if (clearedBed && !sleepingPose && pose===2) pose=null;
                publish();
            },
            reset:function () { pose=null;bed=null;publish(); },
            get sleeping() { return sleeping; },
            get bed() { return bed && {x:bed.x,y:bed.y,z:bed.z}; }
        };
    }
    function attach(bot, presentation) {
        if (!bot || !bot._client || bot.version!=='26.1') return null;
        if (sessions.has(bot)) return sessions.get(bot);
        presentation=presentation || {};
        var emit=bot.emit, closed=false, listeners=[];
        var tracker=createTracker(function (sleeping) {
            if (!sleeping && bot.isSleeping) {
                bot.isSleeping=false;
                emit.call(bot,'wake');
            }
            if (presentation.changed) presentation.changed(sleeping);
        });
        function listen(emitter, name, listener, first) {
            if (first) emitter.prependListener(name,listener);
            else emitter.on(name,listener);
            listeners.push([emitter,name,listener]);
        }
        function reset() { tracker.reset(); }
        function metadata(packet) {
            if (packet.entityId===bot.entity?.id) tracker.metadata(packet.metadata);
        }
        function guardedEmit(name, entity) {
            // mineflayer-mouse emits this BEFORE sleep(), including daytime errors.
            if (name==='goingToSleep') return false;
            if (entity===bot.entity) {
                if (name==='entitySleep' && !tracker.sleeping) return false;
                if (name==='entityWake') {
                    // The native bed plugin emits wake for this animation itself.
                    bot.isSleeping=false;reset();
                }
            }
            return emit.apply(this,arguments);
        }
        bot.emit=guardedEmit;
        listen(bot._client,'entity_metadata',metadata,true);
        // Clear before native respawn listeners replace the local entity.
        listen(bot._client,'respawn',reset,true);
        listen(bot._client,'login',reset,true);
        listen(bot,'respawn',reset);
        listen(bot,'death',reset);
        function dispose() {
            if (closed) return;
            closed=true;reset();
            listeners.forEach(function (entry) { entry[0].removeListener(entry[1],entry[2]); });
            if (bot.emit===guardedEmit) bot.emit=emit;
        }
        listen(bot,'end',dispose);
        var session={tracker:tracker,dispose:dispose,get closed() { return closed; }};
        sessions.set(bot,session);
        return session;
    }
    function confirmed(bot) {
        var session=bot && sessions.get(bot);
        return !!(session && !session.closed && session.tracker.sleeping);
    }
    function eyeHeight(bot, nativeHeight) {
        return confirmed(bot)?0.2:nativeHeight;
    }
    function sleepingView(bot) {
        var session=bot && sessions.get(bot);
        if (!confirmed(bot)) return null;
        var position=session.tracker.bed;
        if (!position || typeof bot.blockAt!=='function' || !bot.entity?.position?.constructor) return {eyeHeight:0.2};
        var Vec3=bot.entity.position.constructor;
        var block=bot.blockAt(new Vec3(position.x,position.y,position.z));
        if (!block || !/(^|_)bed$/.test(block.name) || typeof block.getProperties!=='function') return {eyeHeight:0.2};
        // Vanilla sleeping camera faces the foot, opposite the bed's head-facing.
        var yaw={north:Math.PI,south:0,west:-Math.PI/2,east:Math.PI/2}[block.getProperties().facing];
        // Render-only Mineflayer radians; never call bot.look() (which writes).
        return Number.isFinite(yaw)?{eyeHeight:0.2,yaw:yaw,pitch:0}:{eyeHeight:0.2};
    }
    function install(win) {
        var active=null, value=win.bot, descriptor=Object.getOwnPropertyDescriptor(win,'bot');
        function closeBed() {
            var stack=win.activeModalStack;
            if (!Array.isArray(stack)) return;
            var previous=stack[stack.length-1];
            for (var i=stack.length-1;i>=0;i--) if (stack[i].reactType==='bed') stack.splice(i,1);
            // Same restoration as native hideModal. The native reactive stack's
            // syncModalStackBody subscription handles CSS/pointer-lock guards;
            // never clear body classes manually when another modal remains.
            var current=stack[stack.length-1];
            if (current && current!==previous && typeof current.elem?.show==='function') current.elem.show();
        }
        function connect(bot) {
            if (!bot) {
                if (active) active.session.dispose();
                active=null;return;
            }
            if (!bot || !bot._client || bot.version!=='26.1' || active?.bot===bot) return;
            if (active) active.session.dispose();
            var session=attach(bot,{changed:function (sleeping) {
                if (sleeping && typeof win.showModal==='function') win.showModal({reactType:'bed'});
                else if (!sleeping) closeBed();
            }});
            active={bot:bot,session:session};
        }
        function getBot() { return descriptor?.get?descriptor.get.call(win):value; }
        function setBot(bot) { value=bot;if (descriptor?.set) descriptor.set.call(win,bot);connect(bot); }
        if (!descriptor || descriptor.configurable) {
            Object.defineProperty(win,'bot',{configurable:true,enumerable:true,get:getBot,set:setBot});
        }
        connect(value);
        var interval=win.setInterval(function () { connect(win.bot); },250);
        return {dispose:function () {
            win.clearInterval(interval);
            if (active) active.session.dispose();
            var current=Object.getOwnPropertyDescriptor(win,'bot');
            if (current?.set===setBot) {
                if (descriptor) Object.defineProperty(win,'bot',descriptor);
                else Object.defineProperty(win,'bot',{configurable:true,enumerable:true,writable:true,value:value});
            }
        }};
    }
    return {createTracker:createTracker,attach:attach,confirmed:confirmed,
        eyeHeight:eyeHeight,sleepingView:sleepingView,install:install};
});
