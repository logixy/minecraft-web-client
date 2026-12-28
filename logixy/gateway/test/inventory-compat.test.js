'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {EventEmitter}=require('node:events');
const compat=require('../../site/logixy-inventory');
const mc=require('minecraft-protocol');
const registry=require('prismarine-registry')('26.1');
const serializer=mc.createSerializer({state:mc.states.PLAY,isServer:false,version:'26.1'});
const parser=mc.createDeserializer({state:mc.states.PLAY,isServer:true,version:'26.1'});
const empty={itemCount:0,components:[],removeComponents:[]};
function stack(components=[],id=registry.itemsByName.stone.id,count=8) {
    return {itemId:id,itemCount:count,components,removeComponents:[]};
}
function click(item) {
    return {windowId:0,stateId:17,slot:9,mouseButton:0,mode:0,
        changedSlots:[{location:9,item:empty}],cursorItem:item};
}
function wire(params) {
    const bytes=serializer.createPacketBuffer({name:'window_click',params});
    return parser.parsePacketBuffer(bytes).data.params;
}

test('real 26.1 serializer: empty-component item pickup has correct optional slots',()=>{
    const result=wire(compat.windowClick(click(stack())));
    assert.equal(result.windowId,0);
    assert.equal(result.stateId,17);
    assert.equal(result.changedSlots[0].item,undefined);
    assert.deepEqual(result.cursorItem,stack());
});
test('vanilla damage checksum reference vectors, not Slot bytes or the damage value',()=>{
    // Independently computed with java.util.zip.CRC32C over ByteBuffer
    // LITTLE_ENDIAN.put((byte)8).putInt(value); see vanilla HashOps.createInt.
    assert.equal(compat.damageHash(0),-2146075228);
    assert.equal(compat.damageHash(37),-245894556);
    assert.equal(compat.damageHash(1),1565579036);
    assert.equal(compat.damageHash(1000),-1302569886);
});
test('damaged item serializes an actual signed checksum and preserves removals',()=>{
    const item=stack([{type:'damage',data:37}],registry.itemsByName.iron_pickaxe.id,1);
    item.removeComponents=[{type:'custom_name'}];
    const before=JSON.stringify(item);
    const result=wire(compat.windowClick(click(item)));
    assert.deepEqual(result.cursorItem.components,[{type:'damage',hash:compat.damageHash(37)}]);
    assert.deepEqual(result.cursorItem.removeComponents,[{type:'custom_name'}]);
    assert.equal(JSON.stringify(item),before);
});
test('current inherited conversion silently writes missing hash as zero',()=>{
    const inherited=click(stack([{type:'damage',data:37}]));
    inherited.changedSlots[0].item=undefined;
    const result=wire(inherited);
    assert.deepEqual(result.cursorItem.components,[{type:'damage',hash:0}]);
    assert.notEqual(result.cursorItem.components[0].hash,compat.damageHash(37));
});
test('empty-component inherited conversion alone does not explain ALL moves failing',()=>{
    const inherited=click(stack());
    inherited.changedSlots[0].item=undefined;
    assert.deepEqual(wire(inherited).cursorItem,stack());
});
test('unsupported codecs fail explicitly, never become empty components or zero hashes',()=>{
    const packet=click(stack([{type:'custom_data',data:{type:'compound',value:{}}}]));
    const before=JSON.stringify(packet);
    assert.throws(()=>compat.windowClick(packet),/Unsupported component codec: custom_data/);
    assert.equal(JSON.stringify(packet),before);
    assert.throws(()=>compat.hashedSlot(stack([{type:'damage',data:-1}])),/Invalid damage/);
});
test('already hashed components are preserved; ambiguous data is rejected',()=>{
    const item=stack([{type:'custom_data',hash:-12345}]);
    assert.deepEqual(compat.hashedSlot(item),item);
    assert.throws(()=>compat.hashedSlot(stack([{type:'damage',hash:0,data:37}])),/Ambiguous/);
});
test('cursor drop, shift and native sync fields survive without invented state increments',()=>{
    for (const [mode,slot,button,state] of [[0,-999,0,17],[1,9,0,17],[4,9,1,17],[5,-999,2,-1]]) {
        const packet={...click(empty),mode,slot,mouseButton:button,stateId:state};
        const result=wire(compat.windowClick(packet));
        assert.equal(result.mode,mode);
        assert.equal(result.slot,slot);
        assert.equal(result.mouseButton,button);
        assert.equal(result.stateId,state);
        assert.equal(result.cursorItem,undefined);
    }
});

// Execute exact pinned native factories, not a rewritten click implementation.
// No account, network connection or real player data is used. Gateway's normal
// dependency tree supplies protocol/NBT/registry; bundle path is opt-in.
const bundle=process.env.LOGIXY_INVENTORY_PINNED;
function patchedBundle(source,script='patch-client-inventory.py') {
    return execFileSync('python3',['-c',
        'import runpy,sys;print(runpy.run_path(sys.argv[1])["transform"](sys.stdin.read()),end="")',
        require('node:path').resolve(__dirname,'../../deploy',script)],
        {input:source,maxBuffer:32*1024*1024,stdio:['pipe','pipe','pipe']}).toString();
}
function slotFactory(patched,context) {
    let source=fs.readFileSync(bundle,'utf8');
    assert.equal(createHash('sha256').update(source).digest('hex'),
        'ab89e725c0bb7c214c3545ada626778215ffeb037a0946036a3f2cd2af8f00d0');
    if (patched) {
        source=patchedBundle(source,patched==='mouse'?'patch-client-mouse.py':undefined);
    }
    const chunks=[];
    vm.runInNewContext(source,{self:{webpackChunkminecraft_web_client:chunks}});
    const jsx=(type,props)=>({type,props});
    const supplied={
        4186:{_:Object.assign},
        22312:{_:(object,key,value)=>Object.assign(object,{[key]:value})},
        32801:{_:value=>value},
        52676:{jsx,jsxs:jsx,Fragment:'fragment'},
        75271:{
            useRef:value=>({current:value}),useEffect:()=>{},
            useCallback:callback=>callback,useState:value=>[
                typeof value==='function'?value():value,()=>{}
            ]
        },
        83761:{p:()=>context},47697:{T:()=>({contentSize:18,scale:1})},
        55377:{R:()=>null},6838:{u:()=>null},10343:{d:()=>null},
        49796:{Z:{}},891:{X:()=>true},66270:{Z:{}}
    };
    const module={exports:{}},load=id=>supplied[id] || {};
    load.d=(exports,values)=>{
        for (const [name,get] of Object.entries(values)) Object.defineProperty(exports,name,{get});
    };
    chunks[0][1][70065](module,module.exports,load);
    return module.exports.g;
}
function slotContext(sendAction) {
    const context={
        heldItem:null,sendAction,isDragging:false,dragSlots:[],dragPreview:new Map(),
        hoveredSlot:null,activeNumberKey:null,pKeyActive:false,focusedSlot:null,
        dragEndedRef:{current:false},pressedButtonsRef:{current:new Set()},noPlaceholders:false,
        startDrag:()=>{},addDragSlot:()=>{},endDrag:()=>{},cancelDrag:()=>{},
        setHoveredSlot:()=>{},setPKeyActive:()=>{}
    };
    context.setFocusedSlot=slot=>{context.focusedSlot=slot;};
    return context;
}
function mouse(touch=false) {
    return {button:0,shiftKey:false,preventDefault(){},stopPropagation(){},
        nativeEvent:{sourceCapabilities:{firesTouchEvents:touch}}};
}
test('opening a chest over a stack ignores the world release but accepts the next click and drag',
    {skip:!bundle},()=>{
        const actions=[],context=slotContext(action=>actions.push(action));
        const Slot=slotFactory('mouse',context);
        const slot=Slot({index:13,item:{type:1,count:32}}).props;
        const right=()=>({...mouse(),button:2});
        slot.onMouseUp(right());
        slot.onMouseUp(mouse());
        assert.equal(actions.length,0);
        slot.onMouseDown(right());
        slot.onMouseUp(right());
        slot.onMouseUp(right());
        assert.equal(actions.length,1);
        assert.equal(actions[0].button,'right');
        let releases=0;
        context.isDragging=true;
        context.dragSlots=[13,14];
        context.endDrag=()=>releases++;
        Slot({index:14}).props.onMouseUp(mouse());
        assert.equal(releases,1);
        assert.equal(actions.length,1);
    });
test('pinned Slot: touch-capable browser silently ignores genuine mouse clicks',
    {skip:!bundle},()=>{
        const actions=[],Slot=slotFactory(false,slotContext(action=>actions.push(action)));
        const slot=Slot({index:9,item:{type:1,count:8}});
        slot.props.onMouseDown(mouse());
        slot.props.onMouseUp(mouse());
        assert.equal(actions.length,0);
    });
test('patched exact pinned Slot: real mouse works on touch-capable browser; synthetic mouse does not duplicate touch',
    {skip:!bundle},()=>{
        const actions=[],context=slotContext(action=>actions.push(action));
        const Slot=slotFactory(true,context);
        let slot=Slot({index:9,item:{type:1,count:8}});
        slot.props.onMouseDown(mouse());
        slot.props.onMouseUp(mouse());
        assert.equal(actions.length,1);
        assert.equal(actions[0].slotIndex,9);
        assert.equal(actions[0].type,'click');
        slot=Slot({index:10});
        slot.props.onMouseDown(mouse(true));
        slot.props.onMouseUp(mouse(true));
        assert.equal(actions.length,1);
        // Native touch remains two-tap focus/swap, not a duplicate mouse action.
        const touch={touches:[{clientX:1,clientY:1}],changedTouches:[{clientX:1,clientY:1}],
            preventDefault(){},stopPropagation(){}};
        slot=Slot({index:9});
        slot.props.onTouchStart(touch);slot.props.onTouchEnd(touch);
        assert.equal(context.focusedSlot,9);
        slot=Slot({index:10});
        slot.props.onTouchStart(touch);slot.props.onTouchEnd(touch);
        assert.equal(actions.length,4);
        assert.deepEqual(actions.slice(1).map(action=>action.slotIndex),[9,10,9]);
        slot=Slot({index:11});
        const ordinary=mouse();
        delete ordinary.nativeEvent.sourceCapabilities;
        slot.props.onMouseDown(ordinary);slot.props.onMouseUp(ordinary);
        assert.equal(actions.length,5,'Mouse also works without Chromium sourceCapabilities');
        const entered=[];
        context.isDragging=true;
        context.addDragSlot=slot=>entered.push(slot);
        slot=Slot({index:12});
        slot.props.onMouseEnter(mouse());
        assert.deepEqual(entered,[12],'Real mouse can add slots to a drag on hybrid devices');
        slot.props.onMouseEnter(mouse(true));
        assert.deepEqual(entered,[12],'Synthetic mouse does not add a duplicate drag slot');
    });
test('chunk transform installs at native plugin end with pinned Item, and is idempotent/fail-closed',
    {skip:!bundle},()=>{
        const source=fs.readFileSync(bundle,'utf8'),patched=patchedBundle(source);
        assert.equal(patchedBundle(patched),patched);
        const mixed=patched.replace(
            'globalThis.LogixyInventory.install(m,{Item:eo})','globalThis.LogixyInventory.install(m,{Item:null})');
        assert.throws(()=>patchedBundle(mixed),/Command failed/);
        const slotOnly=patched.replace(
            ';if("26.1"===m.version&&globalThis.LogixyInventory&&"function"==typeof globalThis.LogixyInventory.install)globalThis.LogixyInventory.install(m,{Item:eo})','');
        assert.notEqual(slotOnly,patched);
        assert.throws(()=>patchedBundle(slotOnly),/Mixed inventory patch layout/);
        assert.throws(()=>patchedBundle(source+source),/Command failed/);
        let calls=0,installedItem;
        const native=nativeInventory(()=>{},null,{patched:true,inventoryApi:{install(bot,options) {
            calls++;
            assert.ok(bot.inventory);
            assert.equal(typeof bot.clickWindow,'function');
            assert.equal(typeof bot._syncWindow,'function');
            assert.equal(typeof bot.moveSlotItem,'function');
            assert.ok(bot.inventory.slots.every(item=>item===null));
            installedItem=options.Item;
            return compat.install(bot,options);
        }}});
        assert.equal(calls,1);
        assert.equal(typeof installedItem.fromNotch,'function');
        native.bot._client.emit('set_cursor_item',{contents:stack()});
        assert.ok(native.bot.inventory.selectedItem instanceof installedItem);
        assert.equal(native.bot.inventory.selectedItem.count,8,
            'Empty inventory uses pinned constructor, not a slot-derived class');
        native.bot.emit('end');
        assert.equal(native.bot._logixyAuthoritativeInventory,undefined);
        const absent=nativeInventory(()=>{},null,{patched:true});
        assert.equal(absent.bot._logixyAuthoritativeInventory,undefined,
            'Patched native plugin is harmless without bootstrap script');
    });

function adapterFixture(fakeTimers=false) {
    const bot=new EventEmitter(),client=new EventEmitter(),writes=[],timers=[];
    bot.version='26.1';bot._client=client;
    bot.inventory={id:0,slots:[],selectedItem:null};bot.currentWindow=null;
    const originalWrite=client.write=function (name,params) {writes.push({name,params});};
    const originalClick=bot.clickWindow=async()=>{};
    let api=compat;
    if (fakeTimers) {
        const module={exports:{}};
        vm.runInNewContext(fs.readFileSync(require.resolve('../../site/logixy-inventory'),'utf8'),{
            module,setTimeout:callback=>{timers.push(callback);return timers.length;},
            clearTimeout:()=>{}
        });
        api=module.exports;
    }
    const installed=api.install(bot,{Item:{fromNotch:item=>item && item.itemCount?item:null}});
    return {bot,client,writes,timers,installed,originalWrite,originalClick};
}
const flush=async()=>{await Promise.resolve();await Promise.resolve();};
test('adapter auto-uninstalls on bot/client end, rejecting pending and queued work once',async()=>{
    for (const endTarget of ['bot','client']) {
        const f=adapterFixture(),retainedClick=f.bot.clickWindow,retainedWrite=f.client.write;
        const one=retainedClick(9,0,0),two=retainedClick(10,0,0);
        const settled=Promise.allSettled([one,two]);
        await flush();
        assert.equal(f.writes.length,1);
        f[endTarget].emit('end');
        const results=await settled;
        assert.ok(results.every(result=>result.status==='rejected' && /closed/.test(result.reason.message)));
        assert.equal(f.client.write,f.originalWrite);
        assert.equal(f.bot.clickWindow,f.originalClick);
        assert.equal(f.bot._logixyAuthoritativeInventory,undefined);
        for (const name of ['window_items','set_cursor_item','open_window','close_window','end']) {
            assert.equal(f.client.listenerCount(name),0,name);
        }
        for (const name of ['windowOpen','windowClose','end']) assert.equal(f.bot.listenerCount(name),0,name);
        f.bot.emit('end');f.client.emit('end');
        await assert.rejects(retainedClick(11,0,0),/closed/);
        assert.throws(()=>retainedWrite('window_click',{windowId:0,slot:11,mouseButton:0,mode:0}),/closed/);
        assert.equal(f.writes.length,1);
    }
});
test('window transitions cancel pending and queued clicks, including explicit player id0 close',async()=>{
    for (const kind of ['outgoing-player-close','bot-close-before-null','bot-close-after-null','raw-open','raw-close','bot-open']) {
        const f=adapterFixture();
        if (kind.includes('null')) f.bot.currentWindow={id:4,slots:[],selectedItem:null};
        const one=f.bot.clickWindow(9,0,0),two=f.bot.clickWindow(10,0,0);
        const settled=Promise.allSettled([one,two]);
        await flush();
        if (kind==='outgoing-player-close') f.client.write('close_window',{windowId:0});
        else if (kind==='bot-close-before-null') {
            f.bot.emit('windowClose',f.bot.currentWindow);f.bot.currentWindow=null;
        } else if (kind==='bot-close-after-null') {
            const old=f.bot.currentWindow;f.bot.currentWindow=null;f.bot.emit('windowClose',old);
        } else if (kind==='raw-open') f.client.emit('open_window',{windowId:4});
        else if (kind==='raw-close') f.client.emit('close_window',{windowId:0});
        else f.bot.emit('windowOpen',{id:4});
        assert.ok((await settled).every(result=>result.status==='rejected' && /window changed/.test(result.reason.message)),kind);
        await flush();
        assert.equal(f.writes.filter(packet=>packet.name==='window_click').length,1,kind);
        f.installed.uninstall();
    }
});
test('queued clicks reject silent window replacement even when the numeric id is reused',async()=>{
    const f=adapterFixture(),promise=f.bot.clickWindow(9,0,0);
    const rejected=assert.rejects(promise,/window changed/);
    f.bot.inventory={id:0,slots:[],selectedItem:null};
    await rejected;
    assert.equal(f.writes.length,0);
    f.installed.uninstall();
});
test('explicit id0 close before dispatch sends no clicks; late transition timers do not cancel reopened work',async()=>{
    const f=adapterFixture(true);
    const neverSent=f.bot.clickWindow(9,0,0);
    const cancelled=assert.rejects(neverSent,/window changed/);
    f.client.write('close_window',{windowId:0});
    await cancelled;await flush();
    assert.equal(f.writes.filter(packet=>packet.name==='window_click').length,0);
    const old=f.bot.clickWindow(10,0,0);
    const oldCancelled=assert.rejects(old,/window changed/);
    await flush();
    f.client.write('close_window',{windowId:0});
    await oldCancelled;
    const next=f.bot.clickWindow(11,0,0);
    let resolved=false;
    next.then(()=>{resolved=true;});
    await flush();
    f.timers[0]();
    f.client.emit('window_items',{windowId:7});
    await flush();
    assert.equal(resolved,false);
    f.client.emit('window_items',{windowId:0});
    await next;
    assert.equal(f.writes.filter(packet=>packet.name==='window_click').length,2);
    f.installed.uninstall();
});
test('stale cleared timeouts cannot cancel a newer pending request; timeout blocks ambiguous retries',async()=>{
    const f=adapterFixture(true);
    const first=f.bot.clickWindow(9,0,0);
    await flush();
    f.client.emit('window_items',{windowId:0});
    await first;
    const second=f.bot.clickWindow(10,0,0);
    let secondSettled=false;
    second.then(()=>{secondSettled=true;},()=>{secondSettled=true;});
    await flush();
    f.timers[0](); // Model an already queued callback despite clearTimeout.
    await flush();
    assert.equal(secondSettled,false);
    assert.equal(f.writes.length,2);
    const third=f.bot.clickWindow(11,0,0);
    const rejected=Promise.allSettled([second,third]);
    f.timers[1]();
    assert.ok((await rejected).every(result=>result.status==='rejected' && /timed out/.test(result.reason.message)));
    await assert.rejects(f.bot.clickWindow(12,0,0),/awaiting authoritative/);
    assert.equal(f.writes.length,2);
    f.client.emit('window_items',{windowId:0});
    const recovered=f.bot.clickWindow(13,0,0);
    await flush();
    f.timers[1](); // Late callback still cannot invalidate recovered work.
    f.client.emit('window_items',{windowId:0});
    await recovered;
    assert.equal(f.writes.length,3);
    f.installed.uninstall();
});
test('direct native drag writes are converted one-for-one, preserve caller data and reject wrong window ids',()=>{
    const f=adapterFixture(),packet={windowId:0,stateId:37,slot:-999,mouseButton:0,mode:5,
        changedSlots:[{location:9,item:stack([{type:'custom_data',data:{arbitrary:true}}])}],
        cursorItem:stack([{type:'custom_name',data:'Keep server authority'}])};
    f.bot._stateId=37;
    const before=JSON.stringify(packet);
    for (const [slot,button] of [[-999,0],[9,1],[10,1],[-999,2]]) {
        f.client.write('window_click',{...packet,slot,mouseButton:button});
    }
    assert.equal(f.writes.length,4);
    assert.ok(f.writes.every(write=>write.params.stateId===-1 &&
        write.params.changedSlots.length===0 && write.params.cursorItem===undefined));
    assert.equal(JSON.stringify(packet),before);
    assert.equal(f.bot._stateId,37);
    assert.throws(()=>f.client.write('window_click',{...packet,windowId:7}),/window changed/);
    assert.equal(f.writes.length,4);
    f.installed.uninstall();
});
function nativeInventory(write,client,options={}) {
    const chunks=[];
    const raw=fs.readFileSync(bundle);
    assert.equal(createHash('sha256').update(raw).digest('hex'),
        'ab89e725c0bb7c214c3545ada626778215ffeb037a0946036a3f2cd2af8f00d0',
        'Unexpected pinned 196 bundle');
    vm.runInNewContext(options.patched?patchedBundle(raw.toString()):raw.toString(),{
        self:{webpackChunkminecraft_web_client:chunks},setTimeout,clearTimeout,queueMicrotask,console,
        LogixyInventory:options.inventoryApi
    });
    const factories={...chunks[0][1]},cache={};
    if (process.env.LOGIXY_INVENTORY_POLYFILL) {
        const helpers=[];
        vm.runInNewContext(fs.readFileSync(process.env.LOGIXY_INVENTORY_POLYFILL,'utf8'),{
            self:{webpackChunkminecraft_web_client:helpers}
        });
        Object.assign(factories,helpers[0][1]);
    }
    const connectorEvents=[];
    const supplied={
        48049:require('node:assert'),72100:require('node:events'),
        // Use the pinned chunk's own Vec3 factory (72562), avoiding an unpinned
        // extra test dependency and exercising the same constructor as the UI.
        80888:require('prismarine-nbt'),
        38930:()=>registry,90226:{euclideanMod:(n,m)=>(n%m+m)%m},
        45056:()=>({fromNotch:value=>value}),
        89105:{ZV:()=>null},62652:{},
        7645:{
            aN:()=>({log:value=>connectorEvents.push(value.event),dispose:()=>{}}),
            eM:action=>[action.slotIndex],RH:action=>action.type,
            J1:()=>[],hs:()=>null,hD:()=>null,yR:()=>null
        }
    };
    // Polyfill side effects are already provided by Node; retain the exact SWC
    // async/generator helpers which execute the connector's action dispatcher.
    for (const match of factories[24044].toString().matchAll(/(?:;|,)C\((\d+)\)(?=;|,)/g)) {
        supplied[match[1]]={};
    }
    function load(id) {
        if (Object.hasOwn(supplied,id)) return supplied[id];
        if (!cache[id]) {
            assert.equal(typeof factories[id],'function','Missing pinned module '+id);
            const module={exports:{}};
            cache[id]=module;
            factories[id](module,module.exports,load);
        }
        return cache[id].exports;
    }
    load.d=(exports,values)=>{
        for (const [name,get] of Object.entries(values)) Object.defineProperty(exports,name,{enumerable:true,get});
    };
    load.r=exports=>Object.defineProperty(exports,'__esModule',{value:true});
    const bot=new EventEmitter();
    bot._client=client || new EventEmitter();
    if (write) bot._client.write=write;
    bot.registry=registry;bot.version='26.1';
    bot.supportFeature=registry.supportFeature.bind(registry);
    bot.QUICK_BAR_START=36;
    bot.entity={id:-1};
    bot.game={gameMode:'survival'};
    bot._client.on('login',packet=>{bot.entity.id=packet.entityId;});
    load(69452)(bot,{hideErrors:true});
    return {bot,Item:load(46290)(registry),connector:()=>load(24044).c(bot),connectorEvents};
}
test('pinned Mineflayer+Window: pickup/place damaged and plain stacks through real serializer',
    {skip:!bundle},async()=>{
        const packets=[];
        const {bot,Item}=nativeInventory((name,params)=>{
            assert.equal(name,'window_click');
            packets.push(wire(compat.windowClick(params)));
        });
        assert.equal(typeof Item.toNotchHashed,'undefined');
        const items=Array(46).fill(empty);
        items[9]=stack();
        items[10]=stack([{type:'damage',data:37}],registry.itemsByName.iron_pickaxe.id,1);
        bot._client.emit('window_items',{windowId:0,stateId:23,items,carriedItem:empty});
        for (const [from,to] of [[9,11],[10,12]]) {
            const original=bot.inventory.slots[from];
            await bot.clickWindow(from,0,0);
            assert.equal(bot.inventory.selectedItem,original);
            await bot.clickWindow(to,0,0);
            assert.equal(bot.inventory.slots[from],null);
            assert.equal(bot.inventory.slots[to],original);
            assert.equal(bot.inventory.selectedItem,null);
        }
        assert.equal(packets.length,4);
        assert.ok(packets.every(packet=>packet.stateId===23 && packet.windowId===0));
        assert.deepEqual(packets[2].cursorItem.components,[{type:'damage',hash:compat.damageHash(37)}]);
        assert.equal(packets[3].cursorItem,undefined);
    });
test('pinned native right split loses component patch: do not claim predictor compatibility',
    {skip:!bundle},async()=>{
        const {bot}=nativeInventory(()=>{});
        const items=Array(46).fill(empty);
        items[9]=stack([{type:'damage',data:37}]);
        bot._client.emit('window_items',{windowId:0,stateId:23,items,carriedItem:empty});
        await bot.clickWindow(9,1,0);
        assert.equal(bot.inventory.slots[9].components[0].data,37);
        assert.equal(bot.inventory.selectedItem.count,4);
        assert.deepEqual(Array.from(bot.inventory.selectedItem.components),[]);
    });
test('pinned native shift, slot-drop and cursor-drop through the actual wire codec',
    {skip:!bundle},async()=>{
        const packets=[];
        const {bot}=nativeInventory((name,params)=>{
            assert.equal(name,'window_click');
            packets.push(wire(compat.windowClick(params)));
        });
        const items=Array(46).fill(empty);
        items[9]=stack();
        items[10]=stack([{type:'damage',data:37}],registry.itemsByName.iron_pickaxe.id,1);
        bot._client.emit('window_items',{windowId:0,stateId:31,items,carriedItem:empty});
        await bot.clickWindow(9,0,1);
        assert.equal(bot.inventory.slots[9],null);
        assert.equal(bot.inventory.slots[36].count,8);
        assert.equal(packets[0].mode,1);
        assert.deepEqual(packets[0].changedSlots.map(slot=>slot.location),[9,36]);
        await bot.clickWindow(36,0,4);
        assert.equal(bot.inventory.slots[36].count,7);
        assert.equal(packets[1].changedSlots[0].item.itemCount,7);
        await bot.clickWindow(10,0,0);
        assert.equal(bot.inventory.selectedItem.components[0].data,37);
        await bot.clickWindow(-999,0,0);
        assert.equal(bot.inventory.selectedItem,null);
        assert.equal(packets[3].slot,-999);
        assert.equal(packets[3].cursorItem,undefined);
        assert.ok(packets.every(packet=>packet.stateId===31));
    });
test('pinned native inventory ignores the modern authoritative cursor packet',
    {skip:!bundle},()=>{
        const {bot}=nativeInventory(()=>{});
        const serverSerializer=mc.createSerializer({state:mc.states.PLAY,isServer:true,version:'26.1'});
        const clientParser=mc.createDeserializer({state:mc.states.PLAY,isServer:false,version:'26.1'});
        const bytes=serverSerializer.createPacketBuffer({
            name:'set_cursor_item',params:{contents:stack()}
        });
        const packet=clientParser.parsePacketBuffer(bytes).data;
        assert.equal(bot._client.listenerCount(packet.name),0);
        bot._client.emit(packet.name,packet.params);
        assert.equal(bot.inventory.selectedItem,null);
    });

// Explicit opt-in, dedicated loopback lab only. Never connect these tests to a
// public server or reuse an account. The lab has its own synthetic whitelist.
const lab=process.env.LOGIXY_INVENTORY_LAB==='1';
function labCommand(command) {
    assert.match(command,/^(?:(give|clear|item replace entity|data get entity) WebPlayProbe(?: |$)|gamemode (creative|survival) WebPlayProbe$)/);
    const code="import os;fd=os.open('/home/logic/classic-webplay/stage/inventory-lab/console',os.O_WRONLY|os.O_NONBLOCK);os.write(fd,"+
        JSON.stringify(command+'\n')+".encode());os.close(fd)";
    execFileSync('ssh',['-p','223','logic@s2.logixy.net','python3','-c',"'"+code.replaceAll("'","'\\''")+"'"],
        {stdio:['ignore','pipe','pipe'],timeout:10000});
}
function event(emitter,name,predicate=()=>true) {
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{emitter.off(name,receive);reject(new Error('Timed out: '+name));},10000);
        function receive(value) {
            if (!predicate(value)) return;
            clearTimeout(timer);emitter.off(name,receive);resolve(value);
        }
        emitter.on(name,receive);
    });
}
test('REAL isolated Paper26.3/Via26.1: patched Slot mouse -> pinned connector -> inherited wire -> server',
    {skip:!lab || !bundle,timeout:60000},async()=>{
        const client=mc.createClient({host:'127.0.0.1',port:25583,username:'WebPlayProbe',auth:'offline',version:'26.1'});
        const native=nativeInventory(null,client),{bot}=native;
        const writes=[],errors=[],received=[];
        const raw=client.write;
        // Reproduce inherited shim semantics, including incorrect component
        // pass-through. The plain stack supplied here genuinely has NO patch.
        client.write=function (name,params) {
            if (name==='window_click') {
                params={...params,changedSlots:params.changedSlots.map(slot=>({
                    location:slot.location,item:slot.item.itemCount ? slot.item : undefined
                })),cursorItem:params.cursorItem.itemCount ? params.cursorItem : undefined};
                writes.push(params);
            }
            return raw.call(this,name,params);
        };
        client.on('position',packet=>client.write('teleport_confirm',{teleportId:packet.teleportId}));
        client.on('update_health',packet=>{
            if (packet.health===0) client.write('client_command',{actionId:0});
        });
        client.on('error',error=>errors.push(error.message));
        if (process.env.LOGIXY_INVENTORY_TRACE) {
            client.on('packet',(packet,meta)=>{
                if (['window_items','set_slot','set_cursor_item'].includes(meta.name)) {
                    console.log('LAB RX',meta.name,JSON.stringify(packet));
                }
            });
            client.on('end',reason=>console.log('LAB END',reason));
            client.on('error',error=>console.log('LAB ERROR',error));
        }
        client.on('packet',(packet,meta)=>{
            if (['window_items','set_slot','set_cursor_item','set_player_inventory'].includes(meta.name)) {
                received.push({name:meta.name,packet});
            }
        });
        const alive=event(client,'update_health',packet=>packet.health>0);
        try {
            await event(client,'window_items',packet=>packet.windowId===0);
            await alive;
            labCommand('gamemode creative WebPlayProbe');
            labCommand('clear WebPlayProbe');
            const supplied=event(client,'set_slot',packet=>packet.item.itemCount===8);
            labCommand('give WebPlayProbe minecraft:stone 8');
            const given=await supplied;
            assert.deepEqual(given.item.components,[]);
            const source=given.slot,destination=source===9?10:9;
            async function snapshot() {
                const update=event(client,'window_items',packet=>packet.windowId===0);
                client.write('window_click',{windowId:0,stateId:-1,slot:-1,
                    mouseButton:0,mode:0,changedSlots:[],cursorItem:empty});
                return update;
            }
            const connector=process.env.LOGIXY_INVENTORY_POLYFILL ? native.connector() : null;
            let action;
            const Slot=connector?slotFactory(true,slotContext(value=>{
                action=connector.sendAction(value);
            })):null;
            async function pickup(slot) {
                if (Slot) {
                    const node=Slot({index:slot});
                    action=null;
                    node.props.onMouseDown(mouse());
                    node.props.onMouseUp(mouse());
                    assert.ok(action,'Real mouse reached pinned connector');
                    await action;
                } else await bot.clickWindow(slot,0,0);
            }
            await pickup(source);
            let server=await snapshot();
            assert.equal(server.items[source].itemCount,0);
            assert.equal(server.carriedItem.itemCount,8);
            await pickup(destination);
            server=await snapshot();
            assert.equal(server.items[destination].itemCount,8);
            assert.equal(server.carriedItem.itemCount,0);
            assert.deepEqual(errors,[]);
            if (connector) {
                assert.equal(native.connectorEvents.filter(name=>name==='connector.action.success').length,2);
                assert.equal(native.connectorEvents.filter(name=>name==='connector.action.failure').length,0);
            }
            console.log('LAB inherited plain pickup/place'+(connector?' through patched Slot real mouse + pinned UI connector':'')+
                ': authoritative source empty, destination stone x8, cursor empty; packets='+received.length);
        } finally {
            client.end('Isolated inventory test complete');
        }
    });

test('non-predicting clicks contain no fabricated component hashes or local mutations',
    {skip:!bundle},async()=>{
    const writes=[],{bot,Item}=nativeInventory((name,params)=>writes.push({name,params}));
    const items=Array(46).fill(empty);
    items[9]=stack([{type:'custom_name',data:{type:'string',value:'Lab'}}]);
    bot._client.emit('window_items',{windowId:0,stateId:23,items,carriedItem:empty});
    const before=bot.inventory.slots[9];
    const adapter=compat.install(bot,{Item,timeout:100});
    const pending=bot.clickWindow(9,1,0);
    await Promise.resolve();
    assert.equal(bot.inventory.slots[9],before);
    assert.equal(bot.inventory.selectedItem,null);
    assert.deepEqual(writes[0],{name:'window_click',params:{
        windowId:0,stateId:-1,slot:9,mouseButton:1,mode:0,changedSlots:[],cursorItem:undefined
    }});
    bot._client.emit('window_items',{windowId:0,stateId:24,items,carriedItem:stack([],registry.itemsByName.stone.id,4)});
    await pending;
    bot._client.emit('set_cursor_item',{contents:empty});
    assert.equal(bot.inventory.selectedItem,null);
    adapter.uninstall();
});

test('REAL isolated Paper: authoritative plain, component split/place, shift and swap',
    {skip:!lab || !bundle,timeout:60000},async()=>{
        const client=mc.createClient({host:'127.0.0.1',port:25583,username:'WebPlayProbe',auth:'offline',version:'26.1'});
        const {bot,Item,connector:makeConnector}=nativeInventory(null,client);
        const errors=[];
        client.on('position',packet=>client.write('teleport_confirm',{teleportId:packet.teleportId}));
        client.on('update_health',packet=>{
            if (packet.health===0) client.write('client_command',{actionId:0});
        });
        client.on('error',error=>errors.push(error.message));
        let latest;
        client.on('window_items',packet=>{if (packet.windowId===0) latest=packet;});
        let adapter;
        const alive=event(client,'update_health',packet=>packet.health>0);
        try {
            await event(client,'window_items',packet=>packet.windowId===0);
            await alive;
            labCommand('gamemode creative WebPlayProbe');
            adapter=compat.install(bot,{Item});
            const connector=process.env.LOGIXY_INVENTORY_POLYFILL ? makeConnector() : null;
            async function click(slot,button=0,mode=0) {
                if (connector && mode===0) {
                    await connector.sendAction({type:'click',mode:'normal',
                        button:button?'right':'left',slotIndex:slot});
                } else await bot.clickWindow(slot,button,mode);
            }
            for (const component of [false,true]) {
                labCommand('clear WebPlayProbe');
                const supplied=event(client,'set_slot',packet=>packet.item.itemCount===8);
                labCommand('give WebPlayProbe minecraft:stone'+(component?
                    '[custom_name={text:"Inventory lab"},lore=[{text:"Keep components"}],custom_data={inventory_lab:1}]':'')+' 8');
                const given=await supplied,source=given.slot,destination=source===9?10:9;
                const patch=given.item.components;
                assert.equal(patch.length>0,component);
                await click(source,component?1:0);
                assert.equal(latest.items[source].itemCount,component?4:0);
                assert.equal(latest.carriedItem.itemCount,component?4:8);
                assert.deepEqual(latest.carriedItem.components,patch);
                await click(destination);
                assert.equal(latest.items[destination].itemCount,component?4:8);
                assert.deepEqual(latest.items[destination].components,patch);
                assert.equal(latest.carriedItem.itemCount,0);
                assert.equal(bot.inventory.selectedItem,null);
                if (component) {
                    assert.deepEqual(latest.items[source].components,patch);
                    await click(source,0,1);
                    assert.equal(latest.items[source].itemCount,0);
                    const target=latest.items.findIndex(item=>item.itemCount===4 || item.itemCount===8);
                    assert.ok(target>=0,'Shift move stored server-side');
                    assert.deepEqual(latest.items[target].components,patch);
                    const count=latest.items[destination].itemCount;
                    await click(destination,2,2);
                    assert.equal(latest.items[destination].itemCount,0);
                    assert.equal(latest.items[38].itemCount,count);
                    assert.deepEqual(latest.items[38].components,patch);
                    if (connector) {
                        assert.equal(count,8,'Shift merged the identical component stacks');
                        await click(38);
                        const dragged=event(client,'window_items',packet=>
                            packet.windowId===0 && packet.items[11].itemCount===4 &&
                            packet.items[12].itemCount===4 && packet.carriedItem.itemCount===0);
                        await connector.sendAction({type:'drag',button:'left',slots:[11,12]});
                        await dragged;
                        assert.deepEqual(latest.items[11].components,patch);
                        assert.deepEqual(latest.items[12].components,patch);
                        await click(11,0,4);
                        assert.equal(latest.items[11].itemCount,3);
                        assert.deepEqual(latest.items[11].components,patch);
                        await click(12);
                        const dropped=event(client,'window_items',packet=>
                            packet.windowId===0 && packet.carriedItem.itemCount===0);
                        await connector.sendAction({type:'drop',slotIndex:-1,all:true});
                        await dropped;
                        assert.equal(bot.inventory.selectedItem,null);
                    }
                }
            }
            labCommand('clear WebPlayProbe');
            const supplied=event(client,'set_slot',packet=>packet.item.itemCount===1 &&
                packet.item.itemId===registry.itemsByName.iron_pickaxe.id);
            labCommand('give WebPlayProbe minecraft:iron_pickaxe[damage=37,enchantments={efficiency:2}] 1');
            const given=await supplied,destination=given.slot===9?10:9;
            await click(given.slot);
            assert.deepEqual(latest.carriedItem.components,given.item.components);
            await click(destination);
            assert.deepEqual(latest.items[destination].components,given.item.components);
            assert.equal(latest.carriedItem.itemCount,0);
            assert.deepEqual(errors,[]);
            console.log('LAB authoritative: server confirmed plain moves, named/lore/custom_data split/place/shift/swap/drag/drop, damaged enchanted pickaxe; all patches preserved');
        } finally {
            if (adapter) adapter.uninstall();
            client.end('Isolated authoritative inventory test complete');
        }
    });
