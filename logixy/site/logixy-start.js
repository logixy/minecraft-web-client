(function (root,factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else {
        // currentScript is null once an asynchronous continuation runs.
        var config=api.capture(root.document.currentScript);
        if (root.LogixyStart && root.LogixyStart.instance) return;
        root.LogixyStart=api;
        api.instance=api.install(root,config);
    }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    var instances=new WeakMap();
    function capture(script) {
        return {
            main:script && script.getAttribute('data-main'),
            nonce:script && (script.nonce || script.getAttribute('nonce')) || '',
            referrerPolicy:script && script.getAttribute('referrerpolicy') || ''
        };
    }
    function mainSource(value,base,href) {
        if (typeof value!=='string' || !value.trim()) return null;
        try {
            var url=new URL(value,base), page=new URL(href);
            return /^https?:$/.test(url.protocol) && url.origin===page.origin &&
                !url.username && !url.password ? url.href : null;
        } catch (_) { return null; }
    }
    function takenOver(href) {
        return new URL(href).searchParams.get('logixy')==='taken-over';
    }
    function canonical(name) { return typeof name==='string' && /^[A-Za-z0-9_А-Яа-яЁё]{1,16}$/.test(name); }

    function install(win,config) {
        if (instances.has(win)) return instances.get(win);
        config=Object.assign({},config);
        var doc=win.document, identity=win.LogixyIdentity && win.LogixyIdentity.instance;
        var source=mainSource(config.main,doc.baseURI || win.location.href,win.location.href);
        var initiallyBlocked=takenOver(win.location.href);
        var state='waiting', inserted=false, pending=null, panel=null;
        function blocked() { return initiallyBlocked || takenOver(win.location.href); }
        function clear() { if (panel) { panel.remove();panel=null; } }
        function show(message,canRetry) {
            clear();
            panel=doc.createElement('section');
            panel.id='logixy-start-status';
            panel.setAttribute('role','alert');
            panel.style.cssText='position:fixed;inset:0;z-index:2147483647;background:#14251f;'+
                'color:#ecf5f0;padding:32px;font:16px/1.6 system-ui';
            var text=doc.createElement('p');
            text.textContent=message;
            var link=doc.createElement('a');
            link.href='/webplay/';
            link.textContent='Открыть игру через учётную запись Logixy';
            panel.appendChild(text);
            panel.appendChild(link);
            if (canRetry && identity && typeof identity.refresh==='function') {
                var button=doc.createElement('button');
                button.type='button';
                button.textContent='Повторить проверку сессии';
                button.addEventListener('click',function () { retry(); });
                panel.appendChild(button);
            }
            (doc.body || doc.documentElement).appendChild(panel);
        }
        function checkBlocked() {
            if (!blocked()) return false;
            state='blocked';
            show('Игра продолжена в другой вкладке или на другом устройстве.',false);
            return true;
        }
        function launch(name) {
            if (checkBlocked()) return false;
            if (!canonical(name)) {
                state='identity-error';
                show('Не удалось подтвердить сессию сайта. Войдите на logixy.net или повторите проверку.',true);
                return false;
            }
            if (inserted) return false;
            // Mark before insertion: even a script error must never cause a second
            // execution of a potentially partially initialized application.
            inserted=true;state='loading';clear();
            var script=doc.createElement('script');
            script.async=false;
            script.src=source;
            if (config.nonce) script.nonce=config.nonce;
            if (config.referrerPolicy) script.referrerPolicy=config.referrerPolicy;
            script.addEventListener('load',function () { state='loaded'; });
            script.addEventListener('error',function () {
                state='load-error';
                show('Не удалось загрузить игру. Откройте её заново.',false);
            });
            // No eval, inline script, synthetic lifecycle events or cookie writes.
            (doc.head || doc.documentElement).appendChild(script);
            return true;
        }
        function attempt(refresh) {
            if (pending) return pending;
            if (inserted || checkBlocked()) return Promise.resolve(false);
            if (!source) {
                state='invalid-source';
                show('Неверный адрес игрового клиента.',false);
                return Promise.resolve(false);
            }
            state='waiting';
            // A second click while waiting must not create another request.
            if (panel) panel.querySelectorAll('button').forEach(function (button) { button.disabled=true; });
            pending=Promise.resolve().then(function () {
                if (!identity) return null;
                return refresh ? identity.refresh() : identity.ready;
            }).catch(function () { return null; }).then(launch).catch(function () {
                state=inserted ? 'load-error' : 'identity-error';
                show('Не удалось запустить игру. Откройте её заново.',!inserted);
                return false;
            }).then(function (result) { pending=null;return result; });
            return pending;
        }
        function retry() {
            // Only explicit user action retries session identity, never script loading.
            if (state!=='identity-error' || !identity || typeof identity.refresh!=='function') {
                return pending || Promise.resolve(false);
            }
            return attempt(true);
        }
        var instance={retry:retry,getState:function () { return state; }};
        instances.set(win,instance);
        // ready means the authorization gate completed and main was inserted (true),
        // not that the application finished executing. Null/rejection fails closed.
        instance.ready=attempt(false);
        return instance;
    }
    return {capture:capture,mainSource:mainSource,install:install};
});
