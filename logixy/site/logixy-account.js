// Nickname UI only. Never gates app startup or changes inventory/session authority.
(function (root,factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixyAccountUi=api;api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    function valid(value) { return typeof value==='string' && /^[A-Za-z0-9_А-Яа-яЁё]{1,16}$/.test(value); }
    function install(win) {
        var name=null,pending=null,disposed=false,redirected=false,nativePrompt=win.prompt;
        var style=win.document.createElement('style');
        style.textContent='.username-YkIfut{display:none!important}';
        (win.document.head || win.document.documentElement).appendChild(style);
        function entry() {
            if (!redirected && !disposed) { redirected=true;win.location.assign('/webplay/'); }
        }
        function refresh() {
            if (pending || disposed) return pending || Promise.resolve(null);
            var controller=new win.AbortController();
            var timer=win.setTimeout(function () { controller.abort(); },8000);
            pending=Promise.resolve().then(function () {
                return win.fetch('/webplay/identity.php',{credentials:'same-origin',cache:'no-store',
                    redirect:'error',headers:{Accept:'application/json'},signal:controller.signal});
            }).then(function (response) {
                if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) throw Error('Identity unavailable');
                return response.json();
            }).then(function (value) { return valid(value && value.name)?value.name:null; })
                .catch(function () { return null; }).then(function (value) {
                    win.clearTimeout(timer);
                    if (!disposed) name=value;
                    pending=null;return value;
                });
            return pending;
        }
        function prompt(message) {
            if (message!=='Enter username') return nativePrompt.apply(win,arguments);
            if (!name) entry();
            return name; // Never open a nickname prompt or trust saved overrides.
        }
        function connect(event) {
            if (disposed) return;
            if (!name) {
                // An explicit early Join returns through normal website entry.
                // No waiting/replay loop, app bundle gate or auto-retry is added.
                event.stopImmediatePropagation();event.preventDefault();entry();return;
            }
            if (event.detail && typeof event.detail==='object') {
                try { event.detail.username=name;event.detail.authenticatedAccount=undefined; } catch (_) {}
            }
        }
        win.prompt=prompt;
        win.addEventListener('connect',connect,true);
        win.addEventListener('focus',refresh);
        win.addEventListener('pageshow',refresh);
        var ready=refresh();
        return {ready:ready,refresh:refresh,getName:function () { return name; },dispose:function () {
            disposed=true;name=null;style.remove();
            if (win.prompt===prompt) win.prompt=nativePrompt;
            win.removeEventListener('connect',connect,true);
            win.removeEventListener('focus',refresh);
            win.removeEventListener('pageshow',refresh);
        }};
    }
    return {valid:valid,install:install};
});
