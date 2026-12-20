// Explicit, opt-in inventory interoperability for the pinned 26.1 client.
(function (root,factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else root.LogixyInventory=api;
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    function integer(value,min,max,label) {
        if (!Number.isInteger(value) || value<min || value>max) throw new TypeError(label);
        return value;
    }
    // Vanilla damage's Codec.INT -> HashOps.createInt: tag 8, little-endian
    // signed int, CRC32C (Castagnoli), HashCode.asInt. This is NOT a checksum
    // of network Slot bytes or JSON. No component is discarded on failure.
    // Reference: net.minecraft.util.HashOps; ViaVersion codec/hash/HashOps.java.
    function damageHash(value) {
        integer(value,0,2147483647,'Invalid damage component');
        var bytes=[8,value&255,(value>>>8)&255,(value>>>16)&255,(value>>>24)&255];
        var crc=-1;
        bytes.forEach(function (byte) {
            crc^=byte;
            for (var bit=0;bit<8;bit++) crc=(crc>>>1)^((crc&1)?0x82f63b78:0);
        });
        return (crc^-1)|0;
    }
    function hashedSlot(item,options) {
        if (item==null || item.present===false || item.itemCount===0) return undefined;
        integer(item.itemId,0,2147483647,'Invalid item id');
        integer(item.itemCount,1,2147483647,'Invalid item count');
        if (!Array.isArray(item.components) || !Array.isArray(item.removeComponents)) {
            throw new TypeError('Missing component patch');
        }
        return {
            itemId:item.itemId,itemCount:item.itemCount,
            components:item.components.map(function (component) {
                var hash;
                if (!component || typeof component.type!=='string') throw new TypeError('Invalid component type');
                if (Object.prototype.hasOwnProperty.call(component,'hash')) {
                    if (Object.prototype.hasOwnProperty.call(component,'data')) throw new TypeError('Ambiguous component');
                    hash=component.hash;
                } else if (component.type==='damage') {
                    hash=damageHash(component.data);
                } else if (options && typeof options.hashComponent==='function') {
                    // Extension must implement the component's CODEC with the
                    // session's registry ops, not a generic wire-byte hash.
                    hash=options.hashComponent(component);
                }
                if (!Number.isInteger(hash) || hash<-2147483648 || hash>2147483647) {
                    throw new TypeError('Unsupported component codec: '+component.type);
                }
                return {type:component.type,hash:hash};
            }),
            removeComponents:item.removeComponents.map(function (component) {
                if (!component || typeof component.type!=='string') throw new TypeError('Invalid removed component');
                return {type:component.type};
            })
        };
    }
    function windowClick(params,options) {
        if (!params || !Array.isArray(params.changedSlots)) throw new TypeError('Missing changed slots');
        integer(params.windowId,0,2147483647,'Invalid window id');
        integer(params.stateId,-1,2147483647,'Invalid state id');
        integer(params.slot,-32768,32767,'Invalid slot');
        integer(params.mouseButton,0,127,'Invalid button');
        integer(params.mode,0,6,'Invalid click mode');
        // Keep the native window/state/click values, including the native -1
        // sync request. Never increment a server-owned state id per action.
        return {
            windowId:params.windowId,stateId:params.stateId,slot:params.slot,
            mouseButton:params.mouseButton,mode:params.mode,
            changedSlots:params.changedSlots.map(function (slot) {
                integer(slot.location,0,32767,'Invalid changed slot');
                return {location:slot.location,item:hashedSlot(slot.item,options)};
            }),
            cursorItem:hashedSlot(params.cursorItem,options)
        };
    }
    // A non-predicting client need not encode component hashes. -1 deliberately
    // requests a full authoritative container update after the semantic click;
    // empty predictions do NOT replace the server's items or component patches.
    // Keep this separate from windowClick: that API encodes genuine predictions.
    function authoritativeClick(params) {
        if (!params) throw new TypeError('Missing click');
        integer(params.windowId,0,2147483647,'Invalid window id');
        integer(params.slot,-32768,32767,'Invalid slot');
        integer(params.mouseButton,0,127,'Invalid button');
        integer(params.mode,0,6,'Invalid click mode');
        return {
            windowId:params.windowId,stateId:-1,slot:params.slot,
            mouseButton:params.mouseButton,mode:params.mode,
            changedSlots:[],cursorItem:undefined
        };
    }
    function install(bot,options) {
        options=options || {};
        if (!bot || !bot._client || !bot.inventory) throw new TypeError('Missing inventory bot');
        if (bot.version!=='26.1') throw new TypeError('Unsupported inventory protocol');
        if (bot._logixyAuthoritativeInventory) return bot._logixyAuthoritativeInventory;
        var client=bot._client,write=client.write,nativeClick=bot.clickWindow;
        var closed=false,queue=[],pending=null,generation=0,scheduled=false,unsynced=false;
        function activeWindow() {return bot.currentWindow || bot.inventory;}
        function settle(request,error) {
            if (request.settled) return;
            request.settled=true;
            clearTimeout(request.timer);
            if (pending===request) pending=null;
            if (error) request.reject(error); else request.resolve();
        }
        function invalidate(error,desync) {
            generation++;
            unsynced=!!desync;
            var waiting=queue;
            queue=[];
            if (pending) settle(pending,error);
            waiting.forEach(function (request) {settle(request,error);});
        }
        function transition() {invalidate(new Error('Inventory window changed'));}
        function schedule() {
            if (scheduled || closed) return;
            scheduled=true;
            Promise.resolve().then(function () {scheduled=false;drain();});
        }
        function drain() {
            if (closed || pending || !queue.length) return;
            var request=queue.shift();
            if (request.generation!==generation || request.window!==activeWindow()) {
                settle(request,new Error('Inventory window changed'));
                invalidate(new Error('Inventory window changed'));
                return;
            }
            pending=request;
            request.timer=setTimeout(function () {
                // A cleared timeout can already be queued. It must never reject
                // a newer request, clear its timer, or invalidate its generation.
                if (pending!==request || request.settled) return;
                invalidate(new Error('Authoritative inventory update timed out'),true);
            },options.timeout || 10000);
            try {client.write('window_click',request.params);} catch (error) {
                invalidate(error,true);
            }
        }
        function updated(packet) {
            if (closed || packet.windowId!==activeWindow().id) return;
            if (pending && (pending.window!==activeWindow() || pending.generation!==generation)) {
                invalidate(new Error('Inventory window changed'));
                return;
            }
            // After a timeout do not issue more clicks until an authoritative
            // update arrives: late replies have no request id on this protocol.
            unsynced=false;
            if (pending) settle(pending);
            schedule();
        }
        function cursor(packet) {
            if (closed) return;
            var window=activeWindow();
            // Obtain the pinned Item constructor from existing slots, or use the
            // explicitly supplied constructor when the inventory is all empty.
            var Item=options.Item;
            if (!Item) {
                var item=window.selectedItem || bot.inventory.selectedItem ||
                    window.slots.concat(bot.inventory.slots).find(function (item) {return item;});
                if (item) Item=item.constructor;
            }
            if (!Item) {
                if (packet.contents && packet.contents.itemCount) return;
                window.selectedItem=null;
            } else window.selectedItem=Item.fromNotch(packet.contents);
            bot.emit('setSlot:'+window.id,-1,window.selectedItem);
        }
        function wrappedWrite(name,params) {
            if (name==='close_window' && params && params.windowId===activeWindow().id) transition();
            if (name==='window_click') {
                if (closed) throw new Error('Inventory adapter closed');
                if (unsynced) throw new Error('Inventory awaiting authoritative update');
                if (!params || params.windowId!==activeWindow().id) throw new Error('Inventory window changed');
                params=authoritativeClick(params);
            }
            // Includes the connector's direct drag phases; exactly one native
            // write becomes exactly one wire click, with no extra sync packets.
            return write.call(this,name,params);
        }
        client.write=wrappedWrite;
        client.on('set_cursor_item',cursor);
        client.on('window_items',updated);
        client.on('open_window',transition);
        client.on('close_window',transition);
        client.on('end',uninstall);
        bot.on('windowOpen',transition);
        bot.on('windowClose',transition);
        bot.on('end',uninstall);
        function click(slot,button,mode) {
            if (closed) return Promise.reject(new Error('Inventory adapter closed'));
            if (unsynced) return Promise.reject(new Error('Inventory awaiting authoritative update'));
            var window=activeWindow();
            var params=authoritativeClick({
                windowId:window.id,slot:slot,mouseButton:button,mode:mode
            });
            return new Promise(function (resolve,reject) {
                queue.push({window:window,generation:generation,params:params,
                    resolve:resolve,reject:reject,settled:false,timer:null});
                schedule();
            });
        }
        bot.clickWindow=click;
        function uninstall() {
            if (closed) return;
            closed=true;
            invalidate(new Error('Inventory adapter closed'));
            client.removeListener('set_cursor_item',cursor);
            client.removeListener('window_items',updated);
            client.removeListener('open_window',transition);
            client.removeListener('close_window',transition);
            client.removeListener('end',uninstall);
            bot.removeListener('windowOpen',transition);
            bot.removeListener('windowClose',transition);
            bot.removeListener('end',uninstall);
            if (client.write===wrappedWrite) client.write=write;
            if (bot.clickWindow===click) bot.clickWindow=nativeClick;
            if (bot._logixyAuthoritativeInventory===api) delete bot._logixyAuthoritativeInventory;
        }
        var api={uninstall:uninstall};
        bot._logixyAuthoritativeInventory=api;
        return api;
    }
    return {damageHash:damageHash,hashedSlot:hashedSlot,windowClick:windowClick,
        authoritativeClick:authoritativeClick,install:install};
});
