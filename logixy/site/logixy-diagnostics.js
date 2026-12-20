// Private, bounded crash diagnostics. No packet contents, chat, positions, cookies or credentials.
(function () {
    'use strict';
    var ENDPOINT = '/webplay/report.php';
    var QUEUE_KEY = 'logixy.webplay.reports.v1';
    var TAB_KEY = 'logixy.webplay.tab.v1';
    var started = performance.now(), diagnosticId = '', sending = false, leaving = false;
    var queue = [], attached = new WeakSet(), lastSent = 0, lastSlow = 0;
    var tabId = '', lastKey = '';
    function clean(value, max) {
        return String(value || '').replace(/\b[0-9a-f]{48,}\b/gi, '[redacted]')
            .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
            .replace(/(?:https?|wss?):\/\/[^\s)]+/g, function (url) { return url.split('?')[0].split('#')[0]; })
            .slice(0, max || 600);
    }
    function store() {
        try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-8))); } catch (_) {}
    }
    function browser() {
        var ua = navigator.userAgent;
        var family = /Firefox/.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome|CriOS/.test(ua) ? 'Chrome' : 'Safari/other';
        var os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : 'Linux/other';
        return family + ' / ' + os;
    }
    function context() {
        var bot = window.bot, memory = performance.memory;
        return {
            phase: bot && bot._client ? bot._client.state : 'loading/menu',
            browser: browser(), renderer: String(window.appViewer && window.appViewer.backend && window.appViewer.backend.constructor.name || ''),
            diagnosticId: diagnosticId, hidden: document.hidden, uptimeMs: Math.round(performance.now()-started),
            heapUsedMb: memory ? Math.round(memory.usedJSHeapSize/1048576) : undefined,
            heapLimitMb: memory ? Math.round(memory.jsHeapSizeLimit/1048576) : undefined,
            deviceMemoryGb: navigator.deviceMemory
        };
    }
    function flush() {
        if (sending || !queue.length || Date.now()-lastSent<2000) return;
        sending = true; lastSent = Date.now();
        fetch(ENDPOINT, { method:'POST', credentials:'same-origin', keepalive:true,
            headers:{'Content-Type':'application/json'}, body:JSON.stringify(queue[0])
        }).then(function (response) {
            if (response.ok || response.status===400) { queue.shift(); store(); }
        }).catch(function () {}).finally(function () { sending=false; });
    }
    function report(kind, message, stack, extra) {
        queue.push(Object.assign(context(), {kind:kind,message:clean(message,700),stack:clean(stack,2500)}, extra || {}));
        queue = queue.slice(-8); store(); flush();
    }
    window.logixyReportClientIssue=function (kind,message) { report(kind,message); };
    try {
        tabId = sessionStorage.getItem(TAB_KEY) || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
        sessionStorage.setItem(TAB_KEY,tabId);
        lastKey = 'logixy.webplay.last.'+tabId;
        var previous = JSON.parse(localStorage.getItem(lastKey) || 'null');
        var saved = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
        if (Array.isArray(saved)) queue = saved.slice(-8);
        if (previous && previous.active && Date.now()-previous.time<86400000) {
            report('previous-session-ended','Previous active game page ended without a normal pagehide event','',
                {phase:previous.phase,diagnosticId:previous.diagnosticId || ''});
        }
    } catch (_) {}
    window.addEventListener('error',function (event) {
        if (event.message) report('js-error',event.message,event.error && event.error.stack);
    });
    window.addEventListener('unhandledrejection',function (event) {
        var reason=event.reason;
        report('promise-rejection',reason && reason.message || reason,reason && reason.stack);
    });
    window.addEventListener('webglcontextlost',function () { report('webgl-context-lost','WebGL context lost'); },true);
    // Record only cancelled navigation in active play. No key, URL or chat data.
    var lastNavigation=-Infinity;
    window.addEventListener('beforeunload',function () {
        var client=window.bot && window.bot._client;
        if (!client || client.state!=='play' || !window.miscUiState?.gameLoaded) return;
        var locked=!!document.pointerLockElement;
        setTimeout(function () {
            if (leaving || window.bot?._client!==client || client.state!=='play' ||
                performance.now()-lastNavigation<30000) return;
            lastNavigation=performance.now();
            report('feature-observation','Page navigation interrupted during play; pointerLocked='+locked+
                '; socketOpen='+(client.socket?._ws?.readyState===1));
        },1000);
    });
    window.addEventListener('pagehide',function () {
        leaving=true;
        try { localStorage.setItem(lastKey,JSON.stringify({active:false,time:Date.now()})); } catch (_) {}
        flush();
    });
    var NativeSocket=window.WebSocket;
    window.WebSocket=new Proxy(NativeSocket,{
        construct:function (target,args,newTarget) {
            var socket=Reflect.construct(target,args,newTarget);
            try {
                var url=new URL(args[0],location.href);
                if (url.origin.replace(/^ws/,'http')===location.origin && /\/api\/vm\/net\/socket$/.test(url.pathname)) {
                    socket.addEventListener('close',function (event) {
                        if (!leaving) report('websocket-close',event.reason || 'Proxy connection closed','',{closeCode:event.code});
                    });
                }
            } catch (_) {}
            return socket;
        }
    });
    var nativeOpen=XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open=function (method,url) {
        try {
            var parsed=new URL(url,location.href);
            if (parsed.origin===location.origin && /\/api\/vm\/net\/connect$/.test(parsed.pathname)) {
                this.addEventListener('loadend',function () {
                    if (this.status===200) {
                        try {
                            var value=JSON.parse(this.responseText);
                            if (/^[0-9a-f]{16}$/.test(value.diagnosticId)) diagnosticId=value.diagnosticId;
                        } catch (_) {}
                    } else report('connection-error','Proxy connect HTTP '+this.status);
                },{once:true});
            }
        } catch (_) {}
        return nativeOpen.apply(this,arguments);
    };
    // One bounded readiness observation, not an auto-reconnect watchdog.
    // Log booleans only: never query values, saved options or account details.
    var launchExpected=new URL(location.href).searchParams.get('autoConnect')==='1';
    setTimeout(function () {
        var ui=window.miscUiState || {};
        if (!launchExpected || ui.gameLoaded || leaving) return;
        var loader=window.LogixyStart && window.LogixyStart.instance;
        var loadState=loader && loader.getState ? loader.getState() : 'unavailable';
        report('startup-not-playing','Startup check: loader='+loadState+
            '; configReady='+!!ui.appConfig+'; filesystemReady='+!!ui.fsReady+
            '; botPresent='+!!window.bot+'; hadConnected='+!!ui.hadConnected+
            '; hasErrors='+!!ui.hasErrors);
    },20000);
    var lastTick=performance.now();
    setInterval(function () {
        var now=performance.now(), state=context(), bot=window.bot;
        if (now-lastTick>5000 && !document.hidden && state.phase==='play' && now-lastSlow>30000) {
            lastSlow=now;
            report('slow-frame','Browser main thread or process stalled','',{gapMs:Math.round(now-lastTick)});
        }
        lastTick=now;
        if (bot && !attached.has(bot) && typeof bot.on==='function') {
            attached.add(bot);
            bot.on('end',function (reason) { if (!leaving) report('disconnect',reason || 'Game connection ended'); });
            bot.on('error',function (error) { report('client-error',error.message,error.stack); });
            bot.on('kicked',function (reason) {
                report('server-kick',typeof reason==='string'?reason:'Server disconnected the player');
            });
        }
        try { localStorage.setItem(lastKey,JSON.stringify({active:state.phase==='play',phase:state.phase,
            diagnosticId:diagnosticId,time:Date.now()})); } catch (_) {}
        flush();
    },2000);
})();
