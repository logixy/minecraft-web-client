'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {spawnSync}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {createHash}=require('node:crypto');

const helper=path.resolve(__dirname,'../../deploy/patch-client-ui.py');
const tempRoot=process.env.LOGIXY_TEST_TMP || path.resolve(__dirname,'../.test-tmp');
fs.mkdirSync(tempRoot,{recursive:true,mode:0o700});
function python(code,input='') {
    return spawnSync('python3',['-c',
        'import importlib.util,json,sys\nsys.dont_write_bytecode=True\n'+
        'spec=importlib.util.spec_from_file_location("patch",sys.argv[1])\n'+
        'p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)\n'+code,
        helper],{input,encoding:'utf8'});
}
const fixtures=python('print(json.dumps({"patches":p.PATCHES,"sha":p.ORIGINAL_SHA256}))');
assert.equal(fixtures.status,0,fixtures.stderr);
const {patches,sha}=JSON.parse(fixtures.stdout);

function bot() {
    const value=new EventEmitter();
    value.game={gameMode:'creative'};
    value.inventory={slots:[]};
    value.quickBarSlot=0;
    value.setQuickBarSlot=index=>{ value.quickBarSlot=index; };
    return value;
}
function context(value) {
    const resources=new EventEmitter(),modes=[],names=[],signals=[];
    return {
        bot:value,AbortController,
        s:mode=>modes.push(mode),r:name=>names.push(name),l:()=>{},
        document:{addEventListener(type,fn,options) { signals.push(options.signal); }},
        appViewer:{resourcesManager:resources},
        g:{Ee:()=>true},y:{g4:()=>{}},
        resources,modes,names,signals
    };
}

for (const [index,event] of [[0,'game'],[1,'heldItemChanged']]) {
    test(`${event} original effect reproduces the undefined global cleanup crash`,()=>{
        const ctx=context(bot());
        const cleanup=vm.runInNewContext('('+patches[index][0]+')',ctx)();
        ctx.bot=undefined;
        assert.throws(cleanup,/Cannot read properties of undefined.*off/);
    });
    for (const replacement of ['undefined','other bot']) {
        test(`${event} effect cleans the registered instance after global switches to ${replacement}`,()=>{
            const a=bot(),b=bot(),ctx=context(a);
            const effect=vm.runInNewContext('('+patches[index][1]+')',ctx);
            const cleanup=effect();
            assert.equal(a.listenerCount(event),1);
            const other=()=>{};
            b.on(event,other);
            ctx.bot=replacement==='undefined' ? undefined : b;
            // A callback already queued on A must also read A, never the new global.
            a.game.gameMode='spectator';
            a.emit(event);
            if (index===0) assert.deepEqual(ctx.modes,['spectator']);
            assert.doesNotThrow(cleanup);
            assert.equal(a.listenerCount(event),0);
            assert.equal(b.listenerCount(event),1);
            assert.equal(ctx.resources.listenerCount('assetsTexturesUpdated'),0);
            assert.equal(ctx.resources.listenerCount('assetsInventoryReady'),0);
            for (const signal of ctx.signals) assert.equal(signal.aborted,true);
        });
    }
    test(`${event} effect does not register anything without a bot`,()=>{
        const ctx=context(undefined);
        const effect=vm.runInNewContext('('+patches[index][1]+')',ctx);
        assert.equal(effect(),undefined);
        assert.equal(ctx.signals.length,0);
        assert.equal(ctx.resources.eventNames().length,0);
    });
}

test('exact transformation preserves surrounding source and is idempotent',()=>{
    const source='before;'+patches.map(pair=>pair[0]).join(';between;')+';after';
    const result=python('s=sys.stdin.read();a=p.transform(s);assert p.transform(a)==a;print(a,end="")',source);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout,'before;'+patches.map(pair=>pair[1]).join(';between;')+';after');
});

test('unknown, duplicate, partial and changed effect fixtures fail closed',()=>{
    for (const source of [
        'bot.off("game",onGame)',
        patches[0][0],
        patches.map(pair=>pair[0]).join('')+patches[0][0],
        patches[0][1]+patches[1][0],
        patches.map(pair=>pair[0]).join('').replace('bot.game.gameMode','bot.game.mode')
    ]) {
        const result=python('p.transform(sys.stdin.read())',source);
        assert.notEqual(result.status,0);
        assert.match(result.stderr,/Unexpected hotbar effect patterns/);
    }
});

test('CLI rejects a fixture even when both exact effect patterns are present',()=>{
    const dir=fs.mkdtempSync(path.join(tempRoot,'client-ui-reject-'));
    try {
        const scripts=path.join(dir,'static/js');
        fs.mkdirSync(scripts,{recursive:true});
        const source=patches.map(pair=>pair[0]).join('');
        const original=path.join(scripts,'index.434095cb.js');
        fs.writeFileSync(original,source);
        const result=spawnSync('python3',[helper,dir],{encoding:'utf8'});
        assert.notEqual(result.status,0);
        assert.equal(result.stdout,'');
        assert.match(result.stderr,/Unexpected original client SHA-256/);
        assert.equal(fs.readFileSync(original,'utf8'),source);
        assert.deepEqual(fs.readdirSync(scripts),['index.434095cb.js']);
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

// Keep the 1.4 MB upstream bundle out of the repository. Set this for integration
// against the separately downloaded, unmodified pinned client.
test('pinned original generates deterministic output without modifying original',{
    skip:!process.env.LOGIXY_CLIENT_UI_ORIGINAL
},()=>{
    const raw=fs.readFileSync(process.env.LOGIXY_CLIENT_UI_ORIGINAL);
    assert.equal(createHash('sha256').update(raw).digest('hex'),sha);
    const dir=fs.mkdtempSync(path.join(tempRoot,'client-ui-pinned-'));
    try {
        const scripts=path.join(dir,'static/js');
        fs.mkdirSync(scripts,{recursive:true});
        const original=path.join(scripts,'index.434095cb.js');
        fs.writeFileSync(original,raw);
        const run=()=>spawnSync('python3',[helper,dir],{encoding:'utf8'});
        const first=run(),second=run();
        assert.equal(first.status,0,first.stderr);
        assert.equal(second.status,0,second.stderr);
        assert.equal(first.stdout,second.stdout);
        assert.match(first.stdout,/^\.\/static\/js\/index\.logixy-ui-[a-f0-9]{12}\.js\n$/);
        const output=fs.readFileSync(path.join(dir,first.stdout.trim()));
        assert.ok(first.stdout.includes(createHash('sha256').update(output).digest('hex').slice(0,12)));
        assert.deepEqual(fs.readFileSync(original),raw);
        assert.notDeepEqual(output,raw);
        assert.equal(fs.readdirSync(scripts).length,2);
        for (const [old,patched] of patches) {
            assert.equal(raw.toString().split(old).length-1,1);
            assert.equal(output.toString().split(patched).length-1,1);
        }
        // An existing generated file is never accepted as an input or overwritten.
        fs.writeFileSync(path.join(dir,first.stdout.trim()),'unexpected output');
        const changed=run();
        assert.notEqual(changed.status,0);
        assert.equal(changed.stdout,'');
        assert.match(changed.stderr,/Generated client path contains unexpected contents/);
        fs.unlinkSync(original);
        const missing=run();
        assert.notEqual(missing.status,0);
        assert.equal(missing.stdout,'');
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
