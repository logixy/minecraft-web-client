#!/usr/bin/env python3
"""Adapt the pinned s3 client without changing any s3 deployment."""
import base64
import hashlib
import json
import pathlib
import re
import runpy
import subprocess
import sys

root = pathlib.Path(sys.argv[1])
html = (root / "index.html").read_text()
# Keep the native startup, error and removal handlers. Only replace their markup.
site = pathlib.Path(__file__).parent.parent / "site"
for asset in ("logixy-forest-v1.webp", "logixy-mark-v1.png"):
    (root / asset).write_bytes((site / asset).read_bytes())
loader = (site / "initial-loader.html").read_text()
if "`" in loader or "${" in loader:
    raise ValueError("Unsafe loader template literal")
html, count = re.subn(r'(const loadingDiv = /\* html \*/ `)[^`]*(`\s+const insertLoadingDiv)',
                      lambda m: m[1] + "\n" + loader + m[2], html)
if count != 1:
    raise ValueError("Unexpected initial loader")
html = html.replace("An unexpected error occurred", "Произошла непредвиденная ошибка")
(root / "logixy-ru-v1.json").write_bytes((site / "logixy-ru-v1.json").read_bytes())
bootstrap = [
    ("logixy-language-v3", 1),
    ("logixy-proxy", 3), ("logixy-audio", 1), ("logixy-diagnostics", 4),
    ("logixy-block-sounds", 4), ("logixy-entities", 7), ("logixy-item-visuals", 6), ("logixy-account", 2),
    ("logixy-bed", 1), ("logixy-potions", 2), ("logixy-world-events", 7), ("logixy-portals", 1),
    ("logixy-connection", 3),
]
html = re.sub(r'<!-- LOGIXY_BOOTSTRAP_START -->.*?<!-- LOGIXY_BOOTSTRAP_END -->', '', html, flags=re.S)
for name, version in bootstrap:
    html = re.sub(r'<script src="\./' + re.escape(name) + r'\.js(?:\?[^"]*)?"></script>', '', html)
    source = pathlib.Path(__file__).parent.parent / "site" / (name + ".js")
    (root / (name + ".js")).write_text(source.read_text())
html = html.replace('<script src="./sounds.js?v=logixy26-1"></script>', '')
# Generate bed-only hooks directly from upstream, independent of legacy UI patches.
main_source = subprocess.check_output([
    sys.executable, str(pathlib.Path(__file__).parent / "patch-client-bed.py"), str(root),
], text=True).strip()
mouse_chunk = subprocess.check_output([
    sys.executable, str(pathlib.Path(__file__).parent / "patch-client-mouse.py"), str(root),
], text=True).strip()
main_source, mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-potions.py")))["generate"](
    root, main_source, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-movement.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-world.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-transport.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-riders.py")))["generate"](
    root, mouse_chunk)
mounts = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-mounts.py")))
mouse_chunk = mounts["generate"](root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-sounds.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-arrows.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-aim.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-doors.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-panes.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-ammo.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-enchants.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-raiders.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-stream.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-unload.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-horizon.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-entity-fog.py")))["generate"](
    root, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-sheep.py")))["generate"](
    root, mouse_chunk)
# Ctrl+W can close the tab before Firefox delivers the movement event.
# Provide a modifier-free alternative through the native binding resolver.
source = (root / main_source).read_text()
source = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-appearance.py")))["main"](source)
# The Classic destination uses host:port, not a ws:// server address. Enable
# only the native voice channel and keep credentials out of the console.
for old, new in [
    ('"communication.toggleMicrophone"===e&&(null==(a=toggleMicrophoneMuted)||a())',
     '"communication.toggleMicrophone"===e&&W.Q.isConnected&&(0,F.XT)()'),
    ('viewerConsole:["Backquote"]', 'viewerConsole:[null]'),
    # The gateway reply timeout is independent of the WebRTC ICE timeout.
    ('onVoiceConfig=function(e){P(e)}', 'onVoiceConfig=function(e){clearJoinTimeout(),P(e)}'),
    ('c.connect(e.url,e.token,{autoSubscribe:!1})',
     'c.connect(e.url,e.token,{autoSubscribe:!1,peerConnectionTimeout:25000})'),
    ('(0,j.c0)("Voice chat failed to connect",String(t),!0)',
     '''window.logixyReportClientIssue?.("feature-error",/pc connection|ICE/i.test(String(t))?
        "Voice: WebRTC connection failed":"Voice: signalling failed"),
        (0,j.c0)("Не удалось подключить голосовой чат","Нажмите V, чтобы повторить подключение.",!0)'''),
    ('children:"Voice chat failed to connect. Check the notification for details."',
     # Firefox may only gather candidates for the VPN interface until capture
     # is allowed. Never publish this temporary stream, even on a retry.
     '''children:(/Firefox\\//.test(navigator.userAgent)?[false,true]:[false]).map(withMic=>
       (0,a.jsx)("button",{type:"button",style:{font:"inherit",cursor:"pointer",
        padding:"6px 10px",background:"#555",border:"1px solid #fff",color:"white"},
        children:withMic?"Повторить с доступом к микрофону":"Подключиться повторно",
        onClick:async function(event){
          const button=event.currentTarget;
          const client=window.bot?._client;
          if(!client||client.ended||u.Q.isJoining||!u.Q.isErrored)return;
          const current=()=>window.bot?._client===client&&!client.ended;
          const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
          let stream;
          try{
            if(withMic){
              try{stream=await navigator.mediaDevices.getUserMedia({audio:true})}
              catch{if(current())window.alert("Нет доступа к микрофону. Проверьте разрешения сайта.");return}
              stream.getTracks().forEach(track=>track.enabled=false);
              if(!current()||!u.Q.isErrored||u.Q.isJoining||!button.isConnected)return;
            }
            u.Q.isErrored=false;
            (0,l.Lu)();
            await wait(1100);
            if(!current())return;
            (0,l.iG)();
            for(let i=0;stream&&i<300&&current()&&u.Q.isJoining&&!u.Q.isConnected;i++)await wait(100);
          }finally{stream?.getTracks().forEach(track=>track.stop())}
        }},String(withMic)))'''),
    ('return getIsCustomChannelsEnabled()&&bot.once("login",function(){registerConnectMetadataChannel()',
     'return !getIsCustomChannelsEnabled()&&bot.once("login",registerVoiceChatChannel),getIsCustomChannelsEnabled()&&bot.once("login",function(){registerConnectMetadataChannel()'),
    ('console.log("got voice chat",e);', ''),
    ('case"available":(0,A.fq)();break;', 'case"switch":(0,A.dl)().then(()=>{if(w.YM.voiceChatEnabled&&w.YM.voiceChatConsented)(0,A.iG)()});break;case"available":(0,A.fq)();break;'),
    ('This server offers proximity voice chat. You will hear nearby players, and they will hear you.',
     'Голосовой чат Classic: слышно игроков в радиусе 48 блоков. Для разговора удерживайте Ё.'),
    ('Voice chat is not moderated. You may hear anything other players say.',
     'Голосовой чат не модерируется. Микрофон включается по вашей команде.'),
    ('"Hold ",(0,r.jsx)("b",{children:"`"})," to talk. You can mute individual players at any time from the voice menu (V)."',
     '"Меню голоса и отключение отдельных игроков — V."'),
    ('label:"Enable",onClick:function(){(0,o.iG)()', 'label:"Включить",onClick:function(){(0,o.iG)()'),
    ('label:"No thanks",onClick:function(){return(0,o.FP)()', 'label:"Нет, спасибо",onClick:function(){return(0,o.FP)()'),
    ('x.current=g;var O=!0,render=function(){O&&i.render(a,o)};',
     '''x.current=g;var O=!0,gear=null,render=function(){
         if(!O)return;
         if(gear)gear.sync();
         i.render(a,o)
     };
     if(c&&window.bot?.inventory&&window.world?.entities?.updateEntityEquipment){
         const inv=window.bot.inventory, manager=window.world.entities;
         const group=new C.constructor();
         group.position.y=-16;
         group.rotation.y=Math.PI;
         group.scale.setScalar(16);
         group.playerObject=g;
         g.add(group);
         C.scale.multiplyScalar(.94);
         C.position.y+=R*3;
         let pending;
         function update(slot){
             if(!O||slot<5||slot>8)return;
             manager.updateEntityEquipment(group,{equipment:[null,null,...inv.slots.slice(5,9).reverse()]});
             render();
             clearTimeout(pending);
             pending=setTimeout(render,300);
         }
         gear={sync:()=>manager.syncArmorPositions(group),close:()=>{
             inv.removeListener("updateSlot",update);clearTimeout(pending);
         }};
         inv.on("updateSlot",update);
         update(5);
     }'''),
    ('handlePointerMove),function(){var t;O=!1,void 0!==e', 'handlePointerMove),function(){var t;O=!1,gear?.close(),void 0!==e'),
]:
    if source.count(old) != 1:
        raise ValueError("Unexpected voice channel hook: " + old)
    source = source.replace(old, new)
# WebXR reparents the camera. Restore its local transform under the desktop
# camera container, which receives the mouse/touch rotations after leaving XR.
vr_path='static/js/async/273.dc05e6d6.js'
vr=(root/vr_path).read_text()
for old,new in [
    ('function enableVr(){n.xr.enabled=!0,e.reactiveState.preventEscapeMenu=!0}',
     '''let logixyPose;
     function enableVr(){n.xr.enabled=!0}
     function logixyEnter(){
        const c=e.camera;
        logixyPose={position:c.position.clone(),quaternion:c.quaternion.clone(),scale:c.scale.clone(),
            fov:c.fov,near:c.near,far:c.far,aspect:c.aspect,escape:e.reactiveState.preventEscapeMenu};
        e.reactiveState.preventEscapeMenu=true;
     }
     function logixyExit(){
        const c=e.camera,p=logixyPose;
        e.cameraGroupVr=undefined;
        e.reactiveState.inVrSession=false;
        if(!p)return;
        logixyPose=undefined;
        e.reactiveState.preventEscapeMenu=p.escape;
        e.cameraContainer.add(c);
        c.position.copy(p.position);c.quaternion.copy(p.quaternion);c.scale.copy(p.scale);
        c.fov=p.fov;c.near=p.near;c.far=p.far;
        const canvas=e.renderer.domElement;
        c.aspect=canvas.clientWidth&&canvas.clientHeight?canvas.clientWidth/canvas.clientHeight:p.aspect;
        c.updateProjectionMatrix();c.updateMatrixWorld(true);
     }'''),
    ('m.add(e.camera),e.cameraGroupVr=m','logixyEnter(),m.add(e.camera),e.cameraGroupVr=m'),
    ('e.cameraGroupVr=void 0,e.reactiveState.inVrSession=!1,m.remove(e.camera),S.detach()', 'logixyExit(),S.detach()'),
    ('S.dispose(),disableVr()', 'logixyExit(),S.dispose(),disableVr()')
]:
    if vr.count(old)!=1: raise ValueError('Unexpected VR camera hook')
    vr=vr.replace(old,new)
vr_name='static/js/async/273.logixy-'+hashlib.sha256(vr.encode()).hexdigest()[:12]+'.js'
(root/vr_name).write_text(vr)
if source.count(vr_path)!=1: raise ValueError('Unexpected VR chunk reference')
source=source.replace(vr_path,vr_name)
# Keep the Classic port in connection history and repair older host-only
# entries. Explicit reconnects use a fresh, authenticated website launch.
classic = r'''function logixyClassicOptions(e){
    if(!e||e.singleplayer||e.peerId||e.viewerWsConnect||typeof e.server!=="string")return;
    if(!/^(?:play\.|s2\.)?logixy\.net\.?(?::(?:3939|25565))?(?::26\.1)?$/i.test(e.server.trim()))return;
    e.server="play.logixy.net:3939";
    e.proxy="https://logixy.net:443";
    e.botVersion="26.1";
}'''
retry = '''function logixyClassicRetry(options){
    if(new URL(window.location.href).searchParams.get("logixy")==="taken-over")return true;
    if(options?.singleplayer||options?.peerId||options?.viewerWsConnect)return false;
    if(!options?.server&&!window.matchMedia?.("(display-mode: standalone)").matches&&!window.navigator?.standalone)return false;
    try{window.sessionStorage.removeItem("reconnectOptions")}catch{}
    window.location.replace("/webplay/");
    return true;
}'''
for old,new in [
    ('function connect(e){return _connect.apply(this,arguments)}',
     classic+'function connect(e){logixyClassicOptions(e);return _connect.apply(this,arguments)}'),
    ('(0,et.o)(s.host,e.botVersion)', '(0,et.o)(e.server==="play.logixy.net:3939"?e.server:s.host,e.botVersion)'),
    ('reconnectReload=function(){m.Pc.value&&saveReconnectOptions(m.Pc.value),window.location.reload()}',
     'reconnectReload=function(){if(logixyClassicRetry(m.Pc.value))return;m.Pc.value&&saveReconnectOptions(m.Pc.value),window.location.reload()}'),
    ('function(){m.Pc.value&&(resetAppStatusState()', 'function(){if(logixyClassicRetry(m.Pc.value))return;m.Pc.value&&(resetAppStatusState()'),
    ('"Connection with proxy server lost"', '"Соединение с WebPlay прервано. Проверьте сеть и нажмите «Перезайти»."'),
]:
    if source.count(old)!=1: raise ValueError('Unexpected Classic connection hook: '+old)
    source=source.replace(old,new)
anchor='let E=(0,T.K)(function(){var e,t=(0,u.useRef)(JSON.parse(JSON.stringify(N)))'
if source.count(anchor)!=1: raise ValueError('Missing reconnect UI')
source=source.replace(anchor,retry+anchor)
for button in ['onClick:function(){return S?S():window.location.reload()},children:"Reconnect"', 'onClick:S,children:(0,i.jsx)("b",{children:"Reconnect"']:
    if source.count(button)!=1: raise ValueError('Unexpected reconnect button')
    source=source.replace(button,button.replace('"Reconnect"','"Перезайти"').replace('S?S():window.location.reload()', 'S?S():window.location.replace("/webplay/")'))
def lang_replace(a,b):
    global source
    if source.count(a)!=1: raise ValueError((a,source.count(a)))
    source=source.replace(a,b)
lang_replace('var getAppLanguage=function(){if("auto"===_.language){var e,t;return null!=(t=null==(e=h.N_.appConfig)?void 0:e.defaultLanguage)?t:navigator.language}return _.language}', 'var getAppLanguage=function(){return window.LogixyLang?.resolve(_.language)||"en"}')
lang_replace('watchValue(_,function(e){globalThis.excludeCommunicationDebugEvents','watchValue(_,function(e){window.LogixyLang?.select(e.language)}),watchValue(_,function(e){globalThis.excludeCommunicationDebugEvents')
lang_replace('label:"Language: ".concat(t),buttonLabel:"Change..."','label:translate("Language")+" · "+(t==="auto"?translate("Auto"):t==="ru"?"Русский":"English"),buttonLabel:translate("Change...")')
lang_replace('(0,L.un)("Set Language",','(0,L.un)(translate("Set Language"),')
lang_replace('window._LOAD_MC_DATA()];case 1:return n.sent(),t=u()(e),(0,y.n)(t),window.PrismarineBlock=', 'Promise.all([window._LOAD_MC_DATA(),window.LogixyLang?.load()])];case 1:return n.sent(),t=u()(e),(0,y.n)(t),window.LogixyLang?.apply(t),window.PrismarineBlock=')
for txt in ('Back to Game','Options...','Disconnect','Перезайти','Reconnect','Cancel','Back','Respawn','You Died!','Main Menu','Click to capture mouse','Done','Save','Close','Apply','Play','Login','Connect','Singleplayer','Multiplayer','Join Server','Inventory','Crafting'):
    q=json.dumps(txt,ensure_ascii=False)
    source=source.replace('children:'+q,'children:(window.LogixyLang?.text('+q+')??'+q+')')
lang_replace('children:K?"Joining…":J?"Leave Voice Chat":"Join Voice Chat"','children:translate(K?"Joining…":J?"Leave Voice Chat":"Join Voice Chat")')
msg='"Соединение с WebPlay прервано. Проверьте сеть и нажмите «Перезайти»."'
source=source.replace(msg,'(window.LogixyLang?.text('+msg+')??"WebPlay disconnected.")')
for token in ('children:"Connect to server"', 'content:"Connect to Java servers!"'):
    if source.count(token)!=1: raise ValueError(token)
    field,value=token.split(':')
    source=source.replace(token,field+':translate('+value+')')
def settings_replace(a,b):
    global source
    if source.count(a)!=1: raise ValueError((a,source.count(a)))
    source=source.replace(a,b)
for anchor in ('60444:function(e,t,n){','89500:function(e,t,n){','CustomItemRender=function'):
    i=source.index(anchor)
    j=source.index('},3095:function',i) if anchor.startswith('Custom') else re.search(r'},\d+:function\(',source[i:]).start()+i
    part=source[i:j].replace('translate(','lxSettingsText(')
    if anchor.startswith('Custom'):
        part='lxSettingsText=window.LogixyLang?.settingsText||window.translate,lxTerms=window.LogixyLang?.searchTerms||((...a)=>a.join(" ")),'+part
    else:
        part=part.replace('"use strict";','"use strict";function lxSettingsText(v){return (window.LogixyLang?.settingsText||window.translate)(v)}',1)
    source=source[:i]+part+source[j:]
settings_replace('searchText=function(e){var t,n,r,a,o;', 'originalSearchText=function(e){var t,n,r,a,o;')
settings_replace('},C=new Map,j=!0,x=!1,D=void 0;', '''},searchText=function(e){
    if((0,m.YC)(e))return "";
    const raw=originalSearchText(e);
    if((0,m._M)(e))return raw+" "+lxTerms(e.text,e.keywords);
    const meta=v.FP[e.option],values=e.possibleValues??meta?.possibleValues??[];
    return raw+" "+lxTerms((0,A.K6)(e),(0,A.iu)(e),meta?.performance?.note,...values.flat().filter(x=>typeof x==="string"));
},C=new Map,j=!0,x=!1,D=void 0;''')
settings_replace('var keyMatches=function(e,t){var n,r,a,o,i="".concat(e,','var keyMatches=function(e,t){var n,r,a,o,i=(lxTerms((0,l.Q)((0,c.noCase)(e)),v.FP[e]?.text,v.FP[e]?.tooltip)+" ").concat(e,')
settings_replace('.toLowerCase();return t.every(function(e){return i.includes(e)})','.toLowerCase().replace(/ё/g,"е");return t.every(function(e){return i.includes(e)})')
settings_replace('var n=searchText(e).toLowerCase();','var n=searchText(e).toLowerCase().replace(/ё/g,"е");')
settings_replace('K=U.trim().toLowerCase().split','K=U.trim().toLowerCase().replace(/ё/g,"е").split')
settings_replace(r'1===e.key.length&&/\w/.test(e.key)&&" "!==e.key)&&(null==(n=J.current)',r'1===e.key.length&&/[\wа-яё]/i.test(e.key)&&" "!==e.key)&&(null==(n=J.current)')
settings_replace('"aria-label":"Clear search"','"aria-label":lxSettingsText("Clear search")')
settings_replace('icon:s,label:r})})},reloadNow=', 'icon:s,label:lxSettingsText(r)})})},reloadNow=')
settings_replace('title:i.note,children:null!=(t=h.Cu[i.level])?t:i.level','title:lxSettingsText(i.note),children:lxSettingsText(null!=(t=h.Cu[i.level])?t:i.level)')
settings_replace('note:h.QN[t.option].performance.note','note:lxSettingsText(h.QN[t.option].performance.note)')
settings_replace('title:"Changed settings (".concat','title:lxSettingsText("Changed settings")+" (".concat')
settings_replace('title:"All settings (".concat','title:lxSettingsText("All settings")+" (".concat')
settings_replace('m=r&&lxSettingsText(r),v=null==i?', 'm=r?lxSettingsText(r):window.LogixyLang?.tip(n),v=null==i?')
settings_replace('label:lxSettingsText("Language")+" · "', 'description:window.LogixyLang?.tip("Language"),label:lxSettingsText("Language")+" · "')
settings_replace('16>=x.reduce(function(e,t){return e+(0,s._)(t,2)[1].length}', '16>=x.reduce(function(e,t){return e+lxSettingsText((0,s._)(t,2)[1]).length}')
settings_replace('s.scale=n};setScale(),(0,o.VW)(i.YM,"guiScale"', '''if(e<=980||t<=390){
    const value=Math.min(4,Math.max(1,Number(i.YM.guiScale)||3));
    const max=Math.min(n*1.18,e/220,t/170);
    const base=Math.min(n,max/1.08);
    n=Math.round(100*(value<=3?base*(1+(value-3)*.16):base+(max-base)*(value-3)))/100;
}s.scale=n};setScale(),(0,o.VW)(i.YM,"guiScale"''')
settings_replace('u.$d,{scale:y,children:(0,a.jsx)(u._3,{connector:S', 'u.$d,{scale:/^(?:minecraft:)?(?:merchant|villager)$/.test(k)?Math.min(y,(window.innerWidth-8)/276,(window.innerHeight-8)/166):y,children:(0,a.jsx)(u._3,{connector:S')
settings_replace('disabledReason:y,updateOnDragEnd:t.delayApply','disabledReason:lxSettingsText(y),updateOnDragEnd:t.delayApply')
settings_replace('return -1===e?"Same as X":','return -1===e?lxSettingsText("Same as X"):')
settings_replace('alert("Reload the page to apply this change")','alert(lxSettingsText("Reload the page to apply this change"))')
settings_replace('confirm("Are you sure you want to remove all data (settings, keybindings, servers, username, auth, proxies)?")','confirm(lxSettingsText("Are you sure you want to remove all data (settings, keybindings, servers, username, auth, proxies)?"))')
settings_replace('title:"Download Packets Replay"','title:lxSettingsText("Download Packets Replay")')
settings_replace('title:"Change Renderer (Builtin Graphics Backends)"','title:lxSettingsText("Change Renderer (Builtin Graphics Backends)")')
settings_replace('e.enableWarning,["Enable"]','lxSettingsText(e.enableWarning),["Enable"]')
source = mounts["main"](source)
for label, translation in [('Game Menu', 'Меню игры'), ('Disconnect & Reset', 'Отключиться и сбросить')]:
    literal = json.dumps(label)
    if source.count(literal) != 1:
        raise ValueError("Unexpected pause menu label: " + label)
    source = source.replace(literal, f'(window.LogixyLang?.code==="ru"?"{translation}":{literal})')
overlay = 'var hasText=function(e){return null!=e&&""!==e&&'
row = 'id:"plist-player-".concat(e.uuid),children:['
if source.count(overlay) != 1 or source.count(row) != 1:
    raise ValueError("Unexpected player list layout")
heads = pathlib.Path(__file__).with_name("tab-heads.js").read_text()
source = source.replace(overlay, heads + '\n' + overlay).replace(row, row + 'tabHead(e.username),')
# Version metadata can outlive the HTML in browser caches. Session storage
# holds strings, including "false"; never retry a forced update twice.
for old, new in [
    ('fetch("./version.txt")', 'fetch("./version.txt",{cache:"no-store"})'),
    ('&&sessionStorage.justReloaded)return T("(force reloading, wait)")',
     '&&sessionStorage.justReloaded==="true"&&!new URLSearchParams(location.search).has("update"))'
     'return T("(force reloading, wait)")'),
]:
    if source.count(old) != 1:
        raise ValueError("Unexpected update check: " + old)
    source = source.replace(old, new)
sprint = 'sprint:["ControlLeft","Left Stick"]'
if source.count(sprint) != 1:
    raise ValueError("Unexpected sprint binding")
data = source.replace(sprint, 'sprint:[["ControlLeft","KeyR"],"Left Stick"]').encode()
main_source = './static/js/index.logixy-sprint-' + hashlib.sha256(data).hexdigest()[:12] + '.js'
(root / main_source).write_bytes(data)
main_source, mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-horse.py")))["generate"](
    root, main_source, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-leads.py")))["generate"](
    root, mouse_chunk)
main_source, mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-orbs.py")))["generate"](
    root, main_source, mouse_chunk)
main_source, mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-swim.py")))["generate"](
    root, main_source, mouse_chunk)
main_source, mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-maps.py")))["generate"](
    root, main_source, mouse_chunk)
mouse_chunk = runpy.run_path(str(pathlib.Path(__file__).with_name("patch-client-shield.py")))["generate"](
    root, mouse_chunk)
native_main = '<script defer src="' + main_source + '"></script>'
main = re.search(r'<script defer src="\./static/js/index\.[^"]+\.js"></script>', html)
if main:
    html = html.replace(main.group(0), native_main, 1)
else:
    existing = re.search(r'<script defer src="\./logixy-start\.js[^"]*" data-main="([^"]+)"></script>', html)
    if not existing:
        raise RuntimeError("Cannot identify the pinned main game bundle")
    html = html.replace(existing.group(0), native_main, 1)
html, replacements = re.subn(
    r'<script defer src="\./static/js/(?:196\.3b9fca06|918\.logixy-[\w-]+)\.js"></script>',
    '<script defer src="' + mouse_chunk + '"></script>', html, count=1,
)
if replacements != 1:
    raise RuntimeError("Cannot identify the pinned inventory shared chunk")
html = re.sub(
    r'<script\b[^>]*\bsrc="\./logixy-(?:ui|identity|inventory(?:-diagnostics)?|sleep|start)\.js(?:\?[^"]*)?"[^>]*></script>',
    '', html,
)
block = '<!-- LOGIXY_BOOTSTRAP_START -->\n<link rel="preload" as="script" href="' + main_source + '">\n'
block += "\n".join(f'<script src="./{name}.js?v={version}"></script>' for name, version in bootstrap)
ru_font = base64.b64encode(pathlib.Path(__file__).with_name("logixy-ru.woff2").read_bytes()).decode()
block += '\n<style>' + ''.join(
    f'@font-face{{font-family:{family};src:url(data:font/woff2;base64,{ru_font}) format("woff2");'
    'unicode-range:U+0401,U+0410-044F,U+0451;font-display:swap}'
    for family in ('minecraft', 'mojangles')
) + '</style>'
block += '\n<script src="./sounds.js?v=logixy26-1"></script>\n<!-- LOGIXY_BOOTSTRAP_END -->'
html = html.replace("<head>", "<head>" + block, 1)
html = re.sub(r'<script src="\./b24mc-app\.js[^"]*"></script>', '', html)
for old, new in [("b24mc-proto.js", "logixy-proto.js"), ("b24mc-lock.js", "logixy-lock.js")]:
    content = (root / old if (root / old).exists() else root / new).read_text()
    if "lock" in old:
        content = content.replace("портала Битрикс24", "сайта").replace("[b24mc]", "[logixy]")
    (root / new).write_text(content)
    html = html.replace(old, new)
html = html.replace("b24mc.webmanifest", "logixy.webmanifest").replace('content="b24mc"', 'content="Logixy Classic"')
html = re.sub(r"<title>.*?</title>", "<title>Logixy Classic — Minecraft в браузере</title>", html, flags=re.S)
html = re.sub(r'<link rel="(?:favicon|icon|apple-touch-icon|manifest)"[^>]*>', '', html)
html = html.replace('</head>', '''<link rel="manifest" href="/webplay/client/logixy-manifest.json">
<link rel="icon" type="image/png" sizes="16x16" href="/webplay/logixy-lx-round-16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/webplay/logixy-lx-round-32.png">
<link rel="apple-touch-icon" sizes="180x180" href="/webplay/logixy-lx-round-180.png">
</head>''')
html = re.sub(r"<title>.*?</title>", "<title>Logixy Classic — Minecraft в браузере</title>", html, flags=re.S)
html=html.replace("const loader = loadingDivElem.querySelector('.initial-loader')", "const loader = loadingDivElem.querySelector('.initial-loader')\n          window.LogixyLang?.loader(loader)")
(root / "index.html").write_text(html)
(root / "config.json").write_text(json.dumps({
    "version": 1,
    "defaultHost": "play.logixy.net:3939",
    "defaultProxy": "https://logixy.net:443",
    "defaultProxies": [],
    "mapsProvider": "", "skinTexturesProxy": "", "p2pRelayServer": "",
    "promoteServers": [{"ip": "play.logixy.net:3939", "name": "Logixy Classic", "version": "26.1",
                        "description": "Сервер 26.3 • веб-клиент 26.1"}],
    "rightSideText": "Logixy Classic", "splashText": "Logixy Classic", "splashTextFallback": "Logixy Classic",
    "pauseLinks": [],
    "defaultUsername": "", "allowAutoConnect": True,
    "defaultSettings": {"loadPlayerSkins": False, "renderDistance": 4,
                        "dayCycleAndLighting": True, "newVersionsLighting": True},
    # Do not send project player identities to third-party skin lookup services.
    "forceSettings": {"loadPlayerSkins": False, "remoteSoundsLoadTimeout": 2000},
    "mobileButtons": [
        {"action": "general.chat", "actionHold": "", "label": ""},
        {"action": "general.playersList", "actionHold": "", "icon": "pixelarticons:users", "label": "TAB"},
        {"action": "ui.pauseMenu", "actionHold": "", "label": ""}
    ],
    "displayLanguageSelector": True,
    "supportedLanguages": ["auto - Auto / Авто", "en - English", "ru - Русский"],
    "defaultLanguage": "en"
}, ensure_ascii=False, indent=2) + "\n")
(root / "logixy.webmanifest").write_text(json.dumps({
    "id": "/webplay/", "name": "Logixy Classic", "short_name": "Classic",
    "start_url": "/webplay/", "scope": "/webplay/", "display": "standalone",
    "background_color": "#14251f", "theme_color": "#14251f",
    "icons": [
        {"src": f"/webplay/logixy-lx-round-{name}.png", "sizes": f"{size}x{size}", "type": "image/png", "purpose": purpose}
        for name, size, purpose in [(192, 192, "any"), (512, 512, "any"), ("maskable", 512, "maskable")]
    ]
}, ensure_ascii=False, indent=2) + "\n")
(root / "logixy-manifest.json").write_bytes((root / "logixy.webmanifest").read_bytes())
# The inherited s3 service worker contains s3-specific offline caching. Do not retain it.
# This deliberately network-only worker is scoped to /webplay/client/, never to the project website.
(root / "service-worker.js").write_text(
    "// Logixy webplay: no offline cache for session-dependent game startup.\n"
    "self.addEventListener('install',()=>self.skipWaiting());\n"
    "self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));\n"
)
# Remove only inherited custom s3 files from this isolated copy, not game resources.
for name in ["b24mc-app.js", "b24mc-proto.js", "b24mc-lock.js", "b24mc.webmanifest"]:
    (root / name).unlink(missing_ok=True)
subprocess.run([
    "node",
    str(pathlib.Path(__file__).parent / "build-sound-map.js"),
    str(root),
], check=True)
subprocess.run([
    sys.executable, str(pathlib.Path(__file__).parent / "extract-paintings.py"), str(root),
], check=True)
manifest = {}
for file in sorted(root.rglob("*")):
    if file.is_file():
        manifest[str(file.relative_to(root))] = hashlib.sha256(file.read_bytes()).hexdigest()
(root.parent / "client-checksums.json").write_text(json.dumps(manifest, indent=2) + "\n")
print("Prepared pinned s3 client: 26.1, Logixy proxy only, no s3 sessions or offline cache")
