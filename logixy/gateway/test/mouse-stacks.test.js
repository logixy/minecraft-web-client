'use strict';
// Original pinned inventory + connector + Window; no inventory adapter, semantic
// rewrite, component hash replacement, or server-authoritative click mode.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {createHash}=require('node:crypto');
const {EventEmitter}=require('node:events');
const mc=require('minecraft-protocol');
const registry=require('prismarine-registry')('26.1');
const bundle=process.env.LOGIXY_INVENTORY_PINNED;
const polyfill=process.env.LOGIXY_INVENTORY_POLYFILL;
const inherited=process.env.LOGIXY_INHERITED_PROTO;
const empty={itemCount:0,components:[],removeComponents:[]};
const stone=count=>({itemId:registry.itemsByName.stone.id,itemCount:count,components:[],removeComponents:[]});
const serializer=mc.createSerializer({state:mc.states.PLAY,isServer:false,version:'26.1'});
const parser=mc.createDeserializer({state:mc.states.PLAY,isServer:true,version:'26.1'});
function native(options={}) {
    const raw=fs.readFileSync(bundle),chunks=[];
    assert.equal(createHash('sha256').update(raw).digest('hex'),
        'c3defe6da01d642de265b767aac115202bf06f238328599e30dd8f61944b95de');
    const context={self:{webpackChunkminecraft_web_client:chunks},
        setTimeout,clearTimeout,queueMicrotask,console};
    vm.runInNewContext(raw.toString(),context);
    const factories={...chunks[0][1]},cache={};
    if (polyfill) {
        const extra=[];
        vm.runInNewContext(fs.readFileSync(polyfill,'utf8'),{self:{webpackChunkminecraft_web_client:extra}});
        Object.assign(factories,extra[0][1]);
    }
    const traces=[],packets=[],failures=[];
    let normalize=value=>value;
    if (options.inherited) {
        const source=fs.readFileSync(inherited,'utf8');
        const start=source.indexOf('function isEmptyItem(item)');
        const end=source.indexOf('function fix(client)',start);
        assert.ok(start>=0 && end>start,'Missing inherited empty-slot normalizer');
        const context={};
        vm.runInNewContext(source.slice(start,end)+';globalThis.normalize=fixWindowClick;',context);
        normalize=context.normalize;
    }
    const supplied={
        48049:require('node:assert'),72100:require('node:events'),
        80888:require('prismarine-nbt'),38930:()=>registry,
        90226:{euclideanMod:(n,m)=>(n%m+m)%m},
        45056:()=>({fromNotch:value=>value}),5512:{ZV:()=>null},76826:{},
        21263:{
            aN:()=>({log:value=>traces.push(value.event),dispose(){}}),
            eM:action=>[action.slotIndex],RH:action=>action.type,
            J1:()=>[],hs:()=>null,hD:()=>null,yR:()=>null
        }
    };
    for (const match of factories[88098].toString().matchAll(/(?:;|,)C\((\d+)\)(?=;|,)/g)) {
        supplied[match[1]]={};
    }
    function load(id) {
        if (Object.hasOwn(supplied,id)) return supplied[id];
        if (!cache[id]) {
            assert.equal(typeof factories[id],'function','Missing pinned factory '+id);
            const module={exports:{}};cache[id]=module;
            factories[id](module,module.exports,load);
        }
        return cache[id].exports;
    }
    load.d=(exports,values)=>{
        for (const [key,get] of Object.entries(values)) Object.defineProperty(exports,key,{get});
    };
    load.r=exports=>Object.defineProperty(exports,'__esModule',{value:true});
    const bot=new EventEmitter();
    bot._client=new EventEmitter();
    bot._client.write=function (name,params) {
        const packet={name,params};
        try {
            const bytes=serializer.createPacketBuffer({
                name,params:options.inherited && name==='window_click'?normalize(params):params
            });
            packet.wire=parser.parsePacketBuffer(bytes).data.params;
        } catch (error) {
            packet.serializationError=error.message;
            failures.push(error.message);
        }
        // Record raw params unchanged, including failures. This is not a shim.
        packets.push(packet);
    };
    bot.registry=registry;bot.version='26.1';
    bot.supportFeature=registry.supportFeature.bind(registry);
    bot.QUICK_BAR_START=36;bot.entity={id:1};bot.game={gameMode:'survival'};
    load(69452)(bot,{hideErrors:true});
    const items=Array(46).fill(empty);items[9]=stone(8);
    bot._client.emit('window_items',{windowId:0,stateId:23,items,carriedItem:empty});
    assert.equal(bot._logixyAuthoritativeInventory,undefined);
    assert.equal(context.LogixyInventory,undefined);
    const connector=load(88098).c(bot);
    return {bot,connector,packets,failures,traces,load,supplied,context};
}
function count(item) {return item?item.count:0;}
const options={skip:!bundle || !polyfill};
test('original native stack: pickup eight, right-place exactly one repeatedly, then left-place remainder',options,async()=>{
    const f=native(),inventory=f.bot.inventory;
    await f.connector.sendAction({type:'click',mode:'normal',button:'left',slotIndex:9});
    assert.equal(count(inventory.slots[9]),0);
    assert.equal(count(inventory.selectedItem),8);
    for (let placed=1;placed<=3;placed++) {
        await f.connector.sendAction({type:'click',mode:'normal',button:'right',slotIndex:10});
        assert.equal(count(inventory.slots[10]),placed);
        assert.equal(count(inventory.selectedItem),8-placed);
    }
    await f.connector.sendAction({type:'click',mode:'normal',button:'left',slotIndex:11});
    assert.equal(count(inventory.slots[10]),3);
    assert.equal(count(inventory.slots[11]),5);
    assert.equal(inventory.selectedItem,null);
    assert.equal(f.packets.length,5);
    assert.ok(f.packets.every(packet=>packet.params.mode===0 && packet.params.stateId===23));
    assert.equal(f.traces.filter(event=>event==='connector.action.failure').length,0);
    assert.deepEqual(f.failures,[]);
    assert.equal(f.packets[1].wire.cursorItem.itemCount,7);
    assert.equal(f.packets[3].wire.cursorItem.itemCount,5);
    assert.equal(f.bot._stateId,23);
});
for (const [button,buttons] of [['right',[4,5,5,5,6]],['left',[0,1,1,1,2]]]) {
    test('original native '+button+' drag emits one start, one add per visited slot, one release',options,async()=>{
        const f=native();
        await f.connector.sendAction({type:'click',mode:'normal',button:'left',slotIndex:9});
        await f.connector.sendAction({type:'drag',button,slots:[10,11,12]});
        const drag=f.packets.slice(1);
        assert.deepEqual(drag.map(packet=>packet.params.slot),[-999,10,11,12,-999]);
        assert.deepEqual(drag.map(packet=>packet.params.mouseButton),buttons);
        assert.ok(drag.every(packet=>packet.params.mode===5));
        assert.equal(f.packets.length,6,'Release must not become an extra ordinary click');
        // Native connector deliberately does not apply mode5 to Window. Only
        // server corrections can establish inventory/cursor acceptance here.
        assert.equal(count(f.bot.inventory.selectedItem),8);
        assert.ok([10,11,12].every(slot=>f.bot.inventory.slots[slot]===null));
        // Do not silently "fix" these legacy empty predictions in the test.
        assert.ok(drag.every(packet=>packet.params.cursorItem.present===false));
        assert.ok(drag.every(packet=>packet.serializationError),
            'Unmodified 26.1 serializer rejects native legacy {present:false}; not a successful wire test');
        console.log('KNOWN RAW WIRE LIMITATION ('+button+' drag): '+drag[0].serializationError);
    });
}
for (const button of ['left','right']) {
    test('deployed inherited normalizer already serializes native '+button+' drag without changing its semantic actions',
        {skip:!bundle || !polyfill || !inherited},async()=>{
            const f=native({inherited:true});
            await f.connector.sendAction({type:'click',mode:'normal',button:'left',slotIndex:9});
            await f.connector.sendAction({type:'drag',button,slots:[10,11,12]});
            const drag=f.packets.slice(1);
            assert.deepEqual(f.failures,[]);
            assert.deepEqual(drag.map(packet=>packet.wire.slot),[-999,10,11,12,-999]);
            assert.ok(drag.every(packet=>packet.wire.mode===5));
            assert.ok(drag.every(packet=>packet.wire.cursorItem===undefined));
            assert.ok(drag.every(packet=>packet.params.cursorItem.present===false),
                'Only the existing wire normalizer is used; no new inventory implementation');
            assert.equal(f.packets.length,6);
        });
}

// Minimal deterministic hook host, not a replacement Provider or stack model.
// This executes exact original Provider/Slot callbacks and state updaters. It
// does not pretend to be a mounted browser; the separate fixture covers DOM.
function ui(f) {
    const instances=new Map(),effects=[],listeners=new Map(),actions=[];
    const connector=Object.assign({},f.connector,{sendAction(action) {
        const result=f.connector.sendAction(action);actions.push(result);return result;
    }});
    let current=null,index=0;
    function cell(make) {
        const at=index++;
        if (!current[at]) current[at]=make();
        return current[at];
    }
    const equal=(a,b)=>a && b && a.length===b.length && a.every((value,i)=>Object.is(value,b[i]));
    const react={
        createContext(value) {
            const context={value};context.Provider={context};return context;
        },
        useContext:context=>context.value,
        useState(initial) {
            const state=cell(()=>({value:typeof initial==='function'?initial():initial}));
            return [state.value,value=>{state.value=typeof value==='function'?value(state.value):value;}];
        },
        useRef(value) {return cell(()=>({current:value}));},
        useMemo(callback,deps) {
            const state=cell(()=>({deps:null,value:undefined}));
            if (!equal(state.deps,deps)) {state.value=callback();state.deps=deps;}
            return state.value;
        },
        useCallback(callback,deps) {return react.useMemo(()=>callback,deps);},
        useEffect(callback,deps) {
            const state=cell(()=>({deps:null,cleanup:null}));
            if (!equal(state.deps,deps)) {
                state.deps=deps;
                effects.push(()=>{if (state.cleanup) state.cleanup();state.cleanup=callback();});
            }
        }
    };
    const jsx=(type,props)=>({type,props});
    f.supplied[75271]=react;f.supplied[52676]={jsx,jsxs:jsx,Fragment:'fragment'};
    f.supplied[61129]={T:()=>({contentSize:32,scale:2})};
    f.supplied[74177]={X:()=>false}; // Original desktop branch, not a mobile-gate patch.
    for (const [id,exports] of Object.entries({
        79702:{R:()=>null},62370:{u:()=>null},45296:{d:()=>null},59222:{Z:{}},5256:{Z:{}}
    })) f.supplied[id]=exports;
    f.context.window={
        addEventListener(name,handler) {
            if (!listeners.has(name)) listeners.set(name,new Set());
            listeners.get(name).add(handler);
        },
        removeEventListener(name,handler) {listeners.get(name)?.delete(handler);}
    };
    const Provider=f.load(2214)._,Slot=f.load(68215).g;
    function render(key,component,props) {
        if (!instances.has(key)) instances.set(key,[]);
        current=instances.get(key);index=0;
        const node=component(props);current=null;
        if (node.type?.context) node.type.context.value=node.props.value;
        while (effects.length) effects.shift()();
        return node;
    }
    function refresh() {render('provider',Provider,{connector,children:null});}
    function context() {return f.load(2214).p();}
    function slot(at) {
        const item=context().getSlot(at)?.item;
        return render('slot'+at,Slot,{index:at,item});
    }
    const event=button=>({button:button==='right'?2:0,shiftKey:false,
        preventDefault(){},stopPropagation(){}});
    refresh();
    return {
        context,refresh,
        async click(at,button='left') {
            slot(at).props.onMouseDown(event(button));refresh();
            slot(at).props.onMouseUp(event(button));refresh();
            await Promise.all(actions.splice(0));await Promise.resolve();refresh();
        },
        async drag(button,slots) {
            slot(slots[0]).props.onMouseDown(event(button));refresh();
            for (const at of slots.slice(1)) {slot(at).props.onMouseEnter(event(button));refresh();}
            const preview=Array.from(context().dragPreview,([slot,value])=>({slot,count:value.count}));
            const remainder=context().dragRemainder;
            const releaseHandlers=Array.from(listeners.get('mouseup') || []);
            slot(slots.at(-1)).props.onMouseUp(event(button));refresh();
            // The native global mouseup sees the same release after the slot
            // handler. Its state updater must not emit a duplicate drag.
            for (const listener of releaseHandlers) listener(event(button));
            refresh();await Promise.all(actions.splice(0));await Promise.resolve();refresh();
            return {preview,remainder};
        }
    };
}
for (const [button,slots,counts,remainder] of [
    ['right',[10,11,12],[1,1,1],5],['left',[10,11,12],[2,2,2],2],['left',[10,11],[4,4],0]
]) {
    test('exact original Provider + Slot: '+button+' drag across '+slots.length+' unique slots, including revisit and single release',options,async()=>{
        const f=native(),view=ui(f);
        await view.click(9);
        assert.equal(view.context().heldItem.count,8);
        const before=f.packets.length;
        const preview=await view.drag(button,[slots[0],slots[1],slots[0],...slots.slice(2)]);
        assert.deepEqual(preview.preview.map(slot=>slot.count),counts);
        assert.equal(preview.remainder,remainder);
        const state=view.context().windowState;
        assert.deepEqual(slots.map(slot=>count(state.slots.find(item=>item.index===slot).item)),counts);
        assert.equal(count(view.context().heldItem),remainder);
        assert.equal(view.context().isDragging,false);
        assert.equal(view.context().dragSlots.length,0);
        assert.equal(view.context().dragEndedRef.current,true);
        assert.equal(f.packets.length-before,slots.length+2,'Native release emits exactly one drag sequence');
        assert.equal(f.traces.filter(event=>event==='connector.action.failure').length,0);
        // These are Provider's optimistic visuals, not proof of server slots.
        assert.equal(f.bot.inventory.selectedItem.count,8);
    });
}
test('exact original Provider + Slot: right click places one, not an entire stack',options,async()=>{
    const f=native(),view=ui(f);
    await view.click(9);
    for (let placed=1;placed<=3;placed++) {
        await view.click(10,'right');
        assert.equal(count(f.bot.inventory.slots[10]),placed);
        assert.equal(count(f.bot.inventory.selectedItem),8-placed);
        assert.equal(view.context().heldItem.count,8-placed);
        assert.equal(view.context().isDragging,false);
    }
    assert.equal(f.packets.length,4);
    assert.deepEqual(f.failures,[]);
});
