'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../../site/logixy-account');
function browser() {
    const win=new EventTarget(),navigations=[],nativePrompts=[];
    let account='SitePlayer',fail=false,removed=false;
    const style={remove(){removed=true;}};
    Object.assign(win,{document:{head:{appendChild(){}},createElement:()=>style},
        location:{assign:value=>navigations.push(value)},
        AbortController,setTimeout,clearTimeout,
        prompt:message=>{nativePrompts.push(message);return 'native';},
        fetch:async(url,options)=>{
            assert.equal(url,'/webplay/identity.php');
            assert.equal(options.credentials,'same-origin');
            return {ok:!fail,headers:{get:()=> 'application/json'},json:async()=>({name:account})};
        }});
    Object.defineProperty(win,'bot',{get(){throw Error('Nickname UI must not touch gameplay');}});
    function join() {
        const e=new Event('connect',{cancelable:true});
        e.detail={username:'Manual',authenticatedAccount:{old:true},server:'play.logixy.net:3939'};
        win.dispatchEvent(e);return e;
    }
    return {win,join,navigations,nativePrompts,style,setName:x=>{account=x;},fail:()=>{fail=true;},removed:()=>removed};
}
test('nickname is supplied without touching game initialization or native non-username prompts',async()=>{
    const b=browser(),ui=api.install(b.win);
    await ui.ready;
    assert.match(b.style.textContent,/username-YkIfut/);
    assert.equal(b.win.prompt('Enter username'),'SitePlayer');
    assert.equal(b.nativePrompts.length,0);
    const e=b.join();
    assert.equal(e.defaultPrevented,false);
    assert.equal(e.detail.username,'SitePlayer');
    assert.equal(e.detail.authenticatedAccount,undefined);
    assert.equal(b.win.prompt('Password'),'native');
    assert.deepEqual(b.nativePrompts,['Password']);
    b.setName('OtherPlayer');await ui.refresh();
    assert.equal(b.join().detail.username,'OtherPlayer');
    ui.dispose();
    assert.equal(b.removed(),true);
});
test('missing identity routes an explicit join through website entry once, without replay or typed fallback',async()=>{
    const b=browser();b.fail();
    const ui=api.install(b.win);await ui.ready;
    assert.equal(b.win.prompt('Enter username'),null);
    assert.equal(b.join().defaultPrevented,true);
    assert.equal(b.join().defaultPrevented,true);
    assert.deepEqual(b.navigations,['/webplay/']);
    assert.equal(b.nativePrompts.length,0);
    ui.dispose();
});
