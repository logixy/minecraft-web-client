(function (root,factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixyIdentity=api;api.instance=api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    // Load this adapter synchronously before the game scripts, then await
    // LogixyIdentity.instance.ready before inserting/executing the game bundle.
    // ready resolves to the canonical name or null; null must not launch the game.
    // This lets the bundle parse the canonical query without touching its storage.
    var ENDPOINT='/webplay/identity.php';
    // Deliberately NOT input[name=username] everywhere: the client also renders
    // peer/server password forms and Microsoft-account UI, which we must not alter.
    var FIELDS='.username-YkIfut input, .formPanel-LpnIjp input[name="username"]';

    function identityName(value) {
        return value && typeof value.name==='string' && /^[A-Za-z0-9_А-Яа-яЁё]{1,16}$/.test(value.name)
            ? value.name : null;
    }
    function takenOver(href) {
        return new URL(href).searchParams.get('logixy')==='taken-over';
    }
    function identityUrl(href,name) {
        var url=new URL(href);
        // lockConnect also hides the native Disconnect button, not just nickname
        // editing. Authentication belongs to the gateway, not this UI parameter.
        url.searchParams.delete('lockConnect');
        url.searchParams.delete('logixyLaunch'); // One-shot entry marker, not a reconnect flag.
        // Use the client's fixed-list mode instead of combining its saved history
        // with promoteServers. Existing browser history/settings remain untouched.
        url.searchParams.set('serversList','play.logixy.net:3939 Classic');
        url.searchParams.delete('username'); // A manually supplied query is never authoritative.
        if (name) url.searchParams.set('username',name);
        if (takenOver(href)) {
            ['ip','proxy','autoConnect','serversList'].forEach(function (key) { url.searchParams.delete(key); });
        }
        return url.href;
    }
    function connectDetail(detail,name) {
        // A saved server username/account override must not select a different identity.
        // Keep the address valid for native server-status lookups. The connection
        // version belongs in botVersion, not a third colon-delimited address field.
        return Object.assign({},detail,{username:name,authenticatedAccount:undefined,botVersion:'26.1'});
    }
    function usernamePrompt(message) { return message==='Enter username'; }
    function prepareSiteLaunch(win) {
        var url=new URL(win.location.href);
        if (takenOver(url.href) || url.searchParams.get('logixyLaunch')!=='1' ||
            url.searchParams.get('autoConnect')!=='1' ||
            url.searchParams.get('ip')!=='play.logixy.net:3939') return false;
        // Native startup gives these transient flags priority over the URL.
        // A new website launch must not resume stale options from an older account.
        ['reconnectOptions','delayLoadUntilFocus','delayLoadUntilClick'].forEach(function (key) {
            try { win.sessionStorage.removeItem(key); } catch (_) {}
        });
        return true;
    }

    function install(win) {
        var name=null, pending=null, disposed=false, sequence=0;
        var replaying=new WeakSet(), nativePrompt=win.prompt, observer=null;
        var blocked=takenOver(win.location.href);

        function updateUrl() {
            var href=identityUrl(win.location.href,name);
            if (href!==win.location.href) win.history.replaceState(win.history.state,'',href);
        }
        function fields() {
            win.document.querySelectorAll(FIELDS).forEach(function (input) {
                var canonical=name || '';
                if (input.value!==canonical) {
                    // Set only the display value: do not invoke React's onChange
                    // (which writes username storage and can sync project cookies).
                    var setter=Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set;
                    setter.call(input,canonical);
                }
                input.readOnly=true;
                input.setAttribute('aria-label','Учётная запись сайта Logixy');
                input.title='Имя определяется учётной записью на logixy.net';
                var group=input.closest('.username-YkIfut');
                if (group && !group.hidden) group.hidden=true;
            });
        }
        function notice() {
            if (disposed || !win.document.body || win.document.getElementById('logixy-identity-error')) return;
            var box=win.document.createElement('div');
            box.id='logixy-identity-error';
            box.setAttribute('role','alert');
            box.style.cssText='position:fixed;bottom:16px;left:16px;right:16px;z-index:2147483647;'+
                'padding:16px;background:#14251f;color:#ecf5f0;font:16px system-ui';
            var link=win.document.createElement('a');
            link.href='/webplay/';
            link.textContent='Открыть игру через учётную запись Logixy';
            link.style.color='#a2d18a';
            box.appendChild(link);
            win.document.body.appendChild(box);
        }
        function refresh() {
            if (pending) return pending;
            var controller=new win.AbortController();
            var timer=win.setTimeout(function () { controller.abort(); },8000);
            pending=Promise.resolve().then(function () {
                return win.fetch(ENDPOINT,{
                    credentials:'same-origin',cache:'no-store',redirect:'error',
                    headers:{Accept:'application/json'},signal:controller.signal
                });
            }).then(function (response) {
                if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
                    throw new Error('Identity unavailable');
                }
                return response.json();
            }).then(function (value) {
                name=identityName(value);
                if (!name) throw new Error('Identity unavailable');
                return name;
            }).catch(function () {
                name=null; // Never fall back to URL, localStorage, cookies or typed text.
                return null;
            }).then(function (result) {
                win.clearTimeout(timer);
                pending=null;
                if (!disposed) {
                    updateUrl();fields();
                    var error=win.document.getElementById('logixy-identity-error');
                    if (result && error) error.remove();
                }
                return result;
            });
            return pending;
        }
        function prompt(message) {
            if (!usernamePrompt(message)) return nativePrompt.apply(win,arguments);
            if (!name && !blocked) notice();
            // This precise fallback cannot asynchronously wait. Bootstrap should
            // await ready before loading the game. connect is still refreshed below.
            return blocked ? null : name;
        }
        function connect(event) {
            if (replaying.has(event)) return;
            event.stopImmediatePropagation();
            event.preventDefault();
            if (blocked || disposed) return;
            var request=++sequence, detail=Object.assign({},event.detail);
            refresh().then(function (canonical) {
                if (disposed || blocked || request!==sequence) return;
                if (!canonical) { notice();return; }
                var next=new win.CustomEvent('connect',{detail:connectDetail(detail,canonical)});
                replaying.add(next);
                win.dispatchEvent(next);
            });
        }
        function focus() { if (!blocked) refresh(); }
        function visibility() { if (win.document.visibilityState==='visible') focus(); }
        function edits(event) {
            if (event.target.matches && event.target.matches(FIELDS)) {
                event.stopImmediatePropagation();
                if (event.type==='beforeinput') event.preventDefault();
                fields();
            }
        }
        // Install synchronously, before any game scripts (including deferred scripts).
        win.prompt=prompt;
        win.addEventListener('connect',connect,true);
        win.addEventListener('focus',focus);
        win.addEventListener('pageshow',focus);
        win.document.addEventListener('visibilitychange',visibility);
        win.document.addEventListener('beforeinput',edits,true);
        win.document.addEventListener('input',edits,true);
        if (blocked) {
            // Client-only reconnect state, never the website's auth/user cookies.
            try { win.sessionStorage.removeItem('reconnectOptions'); } catch (_) {}
        }
        prepareSiteLaunch(win);
        updateUrl(); // Strip stale/manual username before the game parses query params.
        observer=new win.MutationObserver(fields);
        observer.observe(win.document.documentElement,{subtree:true,childList:true});
        fields();
        var ready=refresh();
        return {
            ready:ready,
            refresh:refresh,
            getName:function () { return name; },
            dispose:function () {
                disposed=true;sequence++;
                observer.disconnect();
                if (win.prompt===prompt) win.prompt=nativePrompt;
                win.removeEventListener('connect',connect,true);
                win.removeEventListener('focus',focus);
                win.removeEventListener('pageshow',focus);
                win.document.removeEventListener('visibilitychange',visibility);
                win.document.removeEventListener('beforeinput',edits,true);
                win.document.removeEventListener('input',edits,true);
            }
        };
    }
    return {
        identityName:identityName,takenOver:takenOver,identityUrl:identityUrl,
        connectDetail:connectDetail,usernamePrompt:usernamePrompt,prepareSiteLaunch:prepareSiteLaunch,install:install
    };
});
