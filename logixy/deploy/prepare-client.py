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
bootstrap = [
    ("logixy-proxy", 3), ("logixy-audio", 1), ("logixy-diagnostics", 4),
    ("logixy-block-sounds", 4), ("logixy-entities", 7), ("logixy-item-visuals", 6), ("logixy-account", 2),
    ("logixy-bed", 1), ("logixy-potions", 2), ("logixy-world-events", 7),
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
    r'<script defer src="\./static/js/918\.[^"]+\.js"></script>',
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
html = re.sub(r'<link rel="(?:favicon|icon|apple-touch-icon|manifest)"[^>]*>', '', html)
html = html.replace('</head>', '''<link rel="manifest" href="/webplay/client/logixy-manifest.json">
<link rel="icon" type="image/png" sizes="16x16" href="/webplay/logixy-lx-round-16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/webplay/logixy-lx-round-32.png">
<link rel="apple-touch-icon" sizes="180x180" href="/webplay/logixy-lx-round-180.png">
</head>''')
html = re.sub(r"<title>.*?</title>", "<title>Logixy Classic — Minecraft в браузере</title>", html, flags=re.S)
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
    ]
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
