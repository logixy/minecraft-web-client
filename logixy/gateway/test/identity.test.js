'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const identity=require('../../site/logixy-identity.js');

test('only canonical endpoint name is accepted, never query aliases or tokens',()=>{
    assert.equal(identity.identityName({name:'Site_Player',token:'not-used'}),'Site_Player');
    assert.equal(identity.identityName({name:'A'}),'A');
    assert.equal(identity.identityName({name:'Ab'}),'Ab');
    for (const value of [null,{}, {username:'Manual'}, {name:''}, {name:'<script>'},
        {name:'a'.repeat(17)}, {name:42}, {name:'a\nb'}, {name:' Alice '}]) {
        assert.equal(identity.identityName(value),null);
    }
});

test('canonical query replaces manual identity without altering normal launch options',()=>{
    const url=new URL(identity.identityUrl(
        'https://logixy.net/webplay/client/?username=Imposter&ip=play.logixy.net&autoConnect=1#menu','SitePlayer'));
    assert.equal(url.searchParams.get('username'),'SitePlayer');
    assert.equal(url.searchParams.get('autoConnect'),'1');
    assert.equal(url.searchParams.get('ip'),'play.logixy.net');
    assert.equal(url.hash,'#menu');
    assert.equal(new URL(identity.identityUrl(url.href,null)).searchParams.has('username'),false);
});

test('taken-over route never receives launch/reconnect parameters',()=>{
    const href='https://logixy.net/webplay/client/?logixy=taken-over&autoConnect=1&ip=x&proxy=y';
    const url=new URL(identity.identityUrl(href,'SitePlayer'));
    assert.equal(identity.takenOver(url.href),true);
    for (const key of ['ip','proxy','autoConnect']) assert.equal(url.searchParams.has(key),false);
});

test('old locked links regain native Disconnect and always show exactly one Classic server',()=>{
    const url=new URL(identity.identityUrl(
        'https://logixy.net/webplay/client/?lockConnect=true&serversList=other.invalid&autoConnect=1','SitePlayer'));
    assert.equal(url.searchParams.has('lockConnect'),false);
    assert.equal(url.searchParams.get('serversList'),'play.logixy.net:3939 Classic');
    assert.equal(url.searchParams.get('autoConnect'),'1');
    const rows=url.searchParams.get('serversList').split(',');
    assert.equal(rows.length,1);
    assert.deepEqual(rows[0].split(' '),['play.logixy.net:3939','Classic']);
    const taken=new URL(identity.identityUrl(url.href+'&logixy=taken-over','SitePlayer'));
    for (const key of ['lockConnect','autoConnect','serversList']) assert.equal(taken.searchParams.has(key),false);
});

test('only exact native server-list prompt is intercepted',()=>{
    assert.equal(identity.usernamePrompt('Enter username'),true);
    for (const text of ['Password','Enter password','Enter username for peer','Microsoft login','Enter username:','']) {
        assert.equal(identity.usernamePrompt(text),false);
    }
});

test('a fresh site entry clears only transient reconnect/debug flags before native startup',()=>{
    const removed=[];
    const win={location:{href:'https://logixy.net/webplay/client/?logixyLaunch=1&autoConnect=1&ip=play.logixy.net:3939'},
        sessionStorage:{removeItem:key=>removed.push(key)}};
    assert.equal(identity.prepareSiteLaunch(win),true);
    assert.deepEqual(removed,['reconnectOptions','delayLoadUntilFocus','delayLoadUntilClick']);
    const normalized=identity.identityUrl(win.location.href,'SitePlayer');
    assert.equal(new URL(normalized).searchParams.has('logixyLaunch'),false);
    win.location.href=normalized;
    assert.equal(identity.prepareSiteLaunch(win),false);
    assert.equal(removed.length,3);
    for (const suffix of ['', '?logixyLaunch=1', '?logixyLaunch=1&autoConnect=1&ip=other.invalid',
        '?logixy=taken-over&logixyLaunch=1&autoConnect=1&ip=play.logixy.net:3939']) {
        win.location.href='https://logixy.net/webplay/client/'+suffix;
        assert.equal(identity.prepareSiteLaunch(win),false);
    }
    assert.equal(removed.length,3);
});

test('connection always uses site identity, preserves callbacks, and drops account override',()=>{
    const callback=()=>{};
    const original={username:'Manual',authenticatedAccount:{token:'old'},server:'play.logixy.net',
        onSuccessfulPlay:callback,ignoreQs:true};
    const detail=identity.connectDetail(original,'Canonical');
    assert.equal(detail.username,'Canonical');
    assert.equal(detail.authenticatedAccount,undefined);
    assert.equal(detail.onSuccessfulPlay,callback);
    assert.equal(detail.server,'play.logixy.net');
    assert.equal(detail.botVersion,'26.1');
    assert.equal(original.username,'Manual');
});

// Minimal browser surface: no localStorage or cookie API exists, so accidental
// storage/cookie access fails the integration tests instead of silently passing.
function browser() {
    class CustomEvent extends Event {
        constructor(type,options={}) { super(type,options);this.detail=options.detail; }
    }
    const win=new EventTarget(), doc=new EventTarget();
    let responseName='FirstUser', fail=false, calls=0;
    Object.assign(doc,{
        documentElement:{},visibilityState:'visible',body:{},
        querySelectorAll:()=>[],getElementById:()=>null,
        createElement:()=>({setAttribute() {},style:{},appendChild() {}})
    });
    doc.body.appendChild=()=>{};
    Object.assign(win,{
        document:doc,location:{href:'https://logixy.net/webplay/client/?username=Manual'},
        history:{state:null,replaceState(_state,_title,href) { win.location.href=href; }},
        prompt:(message)=>'native:'+message,
        MutationObserver:class { observe() {} disconnect() {} },
        AbortController,CustomEvent,setTimeout,clearTimeout,
        fetch:async(path,options)=>{
            calls++;
            assert.equal(path,'/webplay/identity.php');
            assert.equal(options.credentials,'same-origin');
            assert.equal(options.cache,'no-store');
            assert.equal(options.redirect,'error');
            return {ok:!fail,headers:{get:()=> 'application/json; charset=utf-8'},
                json:async()=>({name:responseName})};
        }
    });
    return {win,CustomEvent,setName(value) { responseName=value; },fail() { fail=true; },
        calls:()=>calls};
}

test('bootstrap, precise prompt and connect refresh reflect a changed website account',async()=>{
    const b=browser(), adapter=identity.install(b.win);
    await adapter.ready;
    assert.equal(adapter.getName(),'FirstUser');
    assert.equal(b.win.prompt('Enter username'),'FirstUser');
    assert.equal(b.win.prompt('Enter password'),'native:Enter password');
    assert.equal(new URL(b.win.location.href).searchParams.get('username'),'FirstUser');
    b.setName('SecondUser');
    const received=new Promise(resolve=>b.win.addEventListener('connect',e=>resolve(e.detail),{once:true}));
    b.win.dispatchEvent(new b.CustomEvent('connect',{detail:{username:'Manual',server:'play.logixy.net'}}));
    const detail=await received;
    assert.equal(detail.username,'SecondUser');
    assert.equal(adapter.getName(),'SecondUser');
    assert.equal(b.calls(),2);
    adapter.dispose();
});

test('session fetch failure clears identity rather than trusting cached/manual input',async()=>{
    const b=browser(), adapter=identity.install(b.win);
    await adapter.ready;
    b.fail();
    assert.equal(await adapter.refresh(),null);
    assert.equal(adapter.getName(),null);
    assert.equal(new URL(b.win.location.href).searchParams.has('username'),false);
    assert.equal(b.win.prompt('Enter username'),null);
    assert.equal(b.win.prompt('Microsoft password'),'native:Microsoft password');
    let received=0;
    b.win.addEventListener('connect',()=>received++);
    b.win.dispatchEvent(new b.CustomEvent('connect',{detail:{username:'Manual'}}));
    await adapter.refresh();
    await Promise.resolve();
    assert.equal(received,0);
    adapter.dispose();
});

test('taken-over menu drops native connect events and never reconnects',async()=>{
    const b=browser();
    const removed=[];
    b.win.sessionStorage={removeItem:key=>removed.push(key)};
    b.win.location.href='https://logixy.net/webplay/client/?logixy=taken-over&autoConnect=1&ip=x';
    const adapter=identity.install(b.win);
    await adapter.ready;
    let count=0;
    b.win.addEventListener('connect',()=>count++);
    b.win.dispatchEvent(new b.CustomEvent('connect',{detail:{username:'Manual'}}));
    await Promise.resolve();
    assert.equal(count,0);
    assert.equal(b.win.prompt('Enter username'),null);
    assert.equal(b.calls(),1);
    assert.deepEqual(removed,['reconnectOptions']);
    adapter.dispose();
});

test('username fields are locked without input events or writes to project user storage',async()=>{
    const b=browser();
    const group={hidden:false}, attributes={};
    class Input {
        get value() { return this.current || ''; }
        set value(value) { this.current=value; }
        setAttribute(key,value) { attributes[key]=value; }
        closest(selector) { return selector==='.username-YkIfut' ? group : null; }
    }
    b.win.HTMLInputElement=Input;
    const input=new Input();
    input.value='Manual';
    b.win.document.querySelectorAll=selector=>{
        assert.equal(selector.includes('input[type="password"]'),false);
        assert.equal(selector.includes('.username-YkIfut input'),true);
        assert.notEqual(selector,'input[name="username"]');
        return [input];
    };
    const adapter=identity.install(b.win);
    await adapter.ready;
    assert.equal(input.value,'FirstUser');
    assert.equal(input.readOnly,true);
    assert.equal(group.hidden,true);
    assert.equal(attributes['aria-label'],'Учётная запись сайта Logixy');
    b.setName('SecondUser');
    await adapter.refresh();
    assert.equal(input.value,'SecondUser');
    adapter.dispose();
});
