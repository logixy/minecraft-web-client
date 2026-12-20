'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const vm=require('node:vm');
const helper=path.resolve(__dirname,'../../deploy/patch-client-mouse.py');
const original=process.env.LOGIXY_INVENTORY_PINNED;
function transform(source) {
    return execFileSync('python3',['-c',
        'import runpy,sys;print(runpy.run_path(sys.argv[1])["transform"](sys.stdin.read()),end="")',
        helper],{input:source,maxBuffer:32*1024*1024,encoding:'utf8'});
}
test('mouse-only transform rejects an unknown source',()=>{
    assert.throws(()=>transform('not the pinned client'),/Command failed/);
});
test('held-item cursor follows genuine input mode without changing inventory or touch semantics',()=>{
    const hook=execFileSync('python3',['-c',
        'import runpy,sys;print(runpy.run_path(sys.argv[1])["CURSOR_HOOK"])',helper],{encoding:'utf8'});
    const listeners=new Map();
    let state=null,mounted=false,dispose;
    const context={
        en:{X:()=>true},
        Q:{useState:()=>[state,value=>{state=value;}],useEffect:effect=>{
            if (!mounted) {mounted=true;dispose=effect();}
        }},
        Date,
        document:{
            addEventListener:(name,fn)=>listeners.set(name,fn),
            removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name);}
        }
    };
    vm.createContext(context);
    vm.runInContext(hook,context);
    const mode=()=>vm.runInContext('logixyCursorTouch()',context);
    assert.equal(mode(),true);
    listeners.get('pointermove')({pointerType:'mouse'});
    assert.equal(mode(),false);
    listeners.get('touchstart')({});
    assert.equal(mode(),true);
    listeners.get('mousedown')({sourceCapabilities:{firesTouchEvents:true}});
    assert.equal(mode(),true);
    listeners.get('pointerdown')({pointerType:'mouse'});
    listeners.get('mousedown')({sourceCapabilities:{firesTouchEvents:false}});
    assert.equal(mode(),false);
    dispose();
    assert.equal(listeners.size,0);
});
test('only Slot gates and cursor input mode change; native inventory and all other code stay byte-identical',
    {skip:!original},()=>{
        const raw=fs.readFileSync(original,'utf8'),patched=transform(raw);
        const pattern=/68215:function\(.*?(?=},\d+:function\()/s;
        const cursor=/32261:function\(.*?(?=},\d+:function\()/s;
        assert.equal(raw.replace(pattern,'SLOT').replace(cursor,'CURSOR'),
            patched.replace(pattern,'SLOT').replace(cursor,'CURSOR'));
        const inventory=/69452:function\(.*?(?=},\d+:function\()/s;
        assert.equal(raw.match(inventory)[0],patched.match(inventory)[0]);
        assert.equal(patched.includes('LogixyInventory.install'),false);
        assert.match(patched.match(pattern)[0],/logixyTouchMouse/);
        assert.match(patched.match(cursor)[0],/logixyCursorTouch/);
        assert.equal(transform(patched),patched);
    });
