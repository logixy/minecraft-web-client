'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const start=require('../../site/logixy-start.js');

function deferred() {
    let resolve,reject;
    const promise=new Promise((yes,no)=>{ resolve=yes;reject=no; });
    return {promise,resolve,reject};
}
function browser(ready=Promise.resolve('SitePlayer')) {
    class Element extends EventTarget {
        constructor(tag) { super();this.tag=tag;this.children=[];this.style={}; }
        appendChild(node) { node.parent=this;this.children.push(node);return node; }
        remove() {
            if (this.parent) this.parent.children=this.parent.children.filter(node=>node!==this);
        }
        setAttribute(key,value) { this[key]=value; }
        querySelectorAll(tag) { return this.children.filter(node=>node.tag===tag); }
    }
    const head=new Element('head'),body=new Element('body');
    let refreshes=0, next='NewSiteUser';
    const win={
        location:{href:'https://logixy.net/webplay/client/'},
        document:{
            baseURI:'https://logixy.net/webplay/client/',
            head,body,documentElement:new Element('html'),
            createElement:tag=>new Element(tag)
        },
        LogixyIdentity:{instance:{ready,refresh() { refreshes++;return Promise.resolve(next); }}}
    };
    return {
        win,scripts:()=>head.children.filter(node=>node.tag==='script'),
        panel:()=>body.children.find(node=>node.id==='logixy-start-status'),
        refreshes:()=>refreshes,setNext:value=>{ next=value; }
    };
}
const config={main:'./static/js/index.434095cb.js',nonce:'test-csp-nonce',referrerPolicy:'same-origin'};

test('capture reads currentScript attributes synchronously and preserves nonce property',()=>{
    const attrs={'data-main':config.main,nonce:'',referrerpolicy:'same-origin'};
    const result=start.capture({nonce:'nonce-property',getAttribute:key=>attrs[key]});
    attrs['data-main']='https://evil.example/game.js';
    assert.deepEqual(result,{main:config.main,nonce:'nonce-property',referrerPolicy:'same-origin'});
    assert.equal(start.capture(null).main,null);
});

test('browser entry captures currentScript before waiting and duplicate loader tags stay single',async()=>{
    const gate=deferred(),b=browser(gate.promise);
    b.win.document.currentScript={
        nonce:'browser-nonce',getAttribute:key=>key==='data-main' ? config.main : null
    };
    const context=vm.createContext({window:b.win,URL});
    const source=fs.readFileSync(require.resolve('../../site/logixy-start.js'),'utf8');
    vm.runInContext(source,context);
    const loader=b.win.LogixyStart.instance;
    b.win.document.currentScript=null;
    vm.runInContext(source,context);
    assert.equal(b.win.LogixyStart.instance,loader);
    gate.resolve('Canonical');
    assert.equal(await loader.ready,true);
    assert.equal(b.scripts().length,1);
    assert.equal(b.scripts()[0].nonce,'browser-nonce');
});

test('main source must be HTTP(S), same-origin and have no embedded credentials',()=>{
    const href='https://logixy.net/webplay/client/';
    assert.equal(start.mainSource(config.main,href,href),href+'static/js/index.434095cb.js');
    for (const value of ['',null,'javascript:alert(1)','data:text/javascript,alert(1)',
        'https://other.example/main.js','//other.example/main.js','http://logixy.net/main.js',
        'https://user:pass@logixy.net/main.js']) {
        assert.equal(start.mainSource(value,href,href),null);
    }
    assert.equal(start.mainSource('./game.js','https://other.example/',href),null);
});

test('game waits for identity ready, copies CSP nonce and executes at most once',async()=>{
    const gate=deferred(), b=browser(gate.promise);
    const loader=start.install(b.win,config);
    assert.equal(b.scripts().length,0);
    await Promise.resolve();
    assert.equal(b.scripts().length,0);
    gate.resolve('A'); // One-character Gravit names are valid.
    assert.equal(await loader.ready,true);
    assert.equal(b.scripts().length,1);
    const script=b.scripts()[0];
    assert.equal(script.src,'https://logixy.net/webplay/client/static/js/index.434095cb.js');
    assert.equal(script.nonce,'test-csp-nonce');
    assert.equal(script.referrerPolicy,'same-origin');
    assert.equal(script.async,false);
    assert.equal(await loader.retry(),false);
    assert.equal(start.install(b.win,config),loader);
    script.dispatchEvent(new Event('load'));
    assert.equal(loader.getState(),'loaded');
    assert.equal(b.scripts().length,1);
    assert.equal(b.refreshes(),0);
});

test('null identity never loads game; safe entry link and explicit current-session retry',async()=>{
    const b=browser(Promise.resolve(null)),loader=start.install(b.win,config);
    assert.equal(await loader.ready,false);
    assert.equal(loader.getState(),'identity-error');
    assert.equal(b.scripts().length,0);
    assert.equal(b.panel().children.find(node=>node.tag==='a').href,'/webplay/');
    assert.equal(b.panel().children.find(node=>node.tag==='button').type,'button');
    assert.equal(b.refreshes(),0); // No automatic retries or navigation.
    const first=loader.retry(),second=loader.retry();
    assert.equal(await first,true);
    assert.equal(await second,true);
    assert.equal(b.refreshes(),1);
    assert.equal(b.scripts().length,1);
    assert.equal(await loader.retry(),false);
    assert.equal(b.panel(),undefined);
});

test('failed retry stays failed without loops; only another user action checks again',async()=>{
    const b=browser(Promise.resolve(null)),loader=start.install(b.win,config);
    await loader.ready;
    b.setNext(null);
    assert.equal(await loader.retry(),false);
    await Promise.resolve();
    assert.equal(b.refreshes(),1);
    assert.equal(b.scripts().length,0);
    b.setNext('SwitchedUser');
    const button=b.panel().children.find(node=>node.tag==='button');
    button.dispatchEvent(new Event('click'));
    await loader.retry();
    assert.equal(b.refreshes(),2);
    assert.equal(b.scripts().length,1);
});

test('taken-over mode is blocked both before and after the identity wait',async()=>{
    const b=browser();
    b.win.location.href+='?logixy=taken-over';
    const loader=start.install(b.win,config);
    assert.equal(await loader.ready,false);
    assert.equal(loader.getState(),'blocked');
    b.win.location.href='https://logixy.net/webplay/client/';
    assert.equal(await loader.retry(),false);
    assert.equal(b.scripts().length,0);
    assert.equal(b.refreshes(),0);
    const gate=deferred(),other=browser(gate.promise);
    const waiting=start.install(other.win,config);
    other.win.location.href+='?logixy=taken-over';
    gate.resolve('SitePlayer');
    assert.equal(await waiting.ready,false);
    assert.equal(other.scripts().length,0);
});

test('invalid main source, rejected readiness and missing adapter all fail closed',async()=>{
    const invalid=browser(),bad=start.install(invalid.win,{main:'https://evil.example/main.js'});
    assert.equal(await bad.ready,false);
    assert.equal(bad.getState(),'invalid-source');
    assert.equal(await bad.retry(),false);
    assert.equal(invalid.scripts().length,0);
    const gate=deferred(),rejected=browser(gate.promise);
    const loader=start.install(rejected.win,config);
    gate.reject(new Error('session unavailable'));
    assert.equal(await loader.ready,false);
    assert.equal(rejected.scripts().length,0);
    const missing=browser();
    delete missing.win.LogixyIdentity;
    assert.equal(await start.install(missing.win,config).ready,false);
    assert.equal(missing.scripts().length,0);
});

test('query usernames and malformed identity results cannot bypass readiness',async()=>{
    for (const value of ['',undefined,{name:'Manual'},'bad name','x'.repeat(17)]) {
        const b=browser(Promise.resolve(value));
        b.win.location.href+='?username=Manual';
        const loader=start.install(b.win,config);
        assert.equal(await loader.ready,false);
        assert.equal(b.scripts().length,0);
        assert.equal(b.refreshes(),0);
    }
});

test('script load failure cannot execute main twice, even via retry or reinstall',async()=>{
    const b=browser(),loader=start.install(b.win,config);
    await loader.ready;
    b.scripts()[0].dispatchEvent(new Event('error'));
    assert.equal(loader.getState(),'load-error');
    assert.equal(await loader.retry(),false);
    assert.equal(start.install(b.win,config),loader);
    assert.equal(b.scripts().length,1);
    assert.equal(b.panel().children.some(node=>node.tag==='button'),false);
    assert.equal(b.refreshes(),0);
});
