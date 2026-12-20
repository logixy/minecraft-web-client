// Normalize links saved before the origin-only proxy fix. No credentials are stored here.
(function () {
    'use strict';
    var url = new URL(window.location.href);
    if (url.searchParams.get('logixyLaunch') === '1' &&
        url.searchParams.get('logixy') !== 'taken-over' &&
        url.searchParams.get('ip') === 'play.logixy.net:3939' &&
        url.searchParams.get('autoConnect') === '1') {
        // Native startup reads reconnectOptions before the website launch URL.
        ['reconnectOptions','delayLoadUntilFocus','delayLoadUntilClick'].forEach(function (key) {
            try { window.sessionStorage.removeItem(key); } catch (_) {}
        });
        // The deferred client snapshots its query before DOMContentLoaded.
        // Consume the launch so a subsequent reload cannot repeat it.
        window.addEventListener('DOMContentLoaded', function () {
            var current = new URL(window.location.href);
            ['ip','version','username','proxy','autoConnect'].forEach(function (key) {
                if (current.searchParams.get(key) === url.searchParams.get(key)) current.searchParams.delete(key);
            });
            window.history.replaceState(window.history.state, '', current.href);
        }, {once:true});
    }
    ['lockConnect','serversList','logixyLaunch'].forEach(function (key) { url.searchParams.delete(key); });
    var proxy = url.searchParams.get('proxy');
    if (proxy === 'https://logixy.net/webplay' || proxy === 'https://logixy.net/webplay:443') {
        url.searchParams.set('proxy', 'https://logixy.net:443');
        window.history.replaceState(null, '', url.href);
    }
    // Session transport guard only; no inventory, modal, focus or nickname UI.
    // Retain newest-device semantics after the owner's interface rollback.
    if (url.searchParams.get('logixy') === 'taken-over') {
        try { window.sessionStorage.removeItem('reconnectOptions'); } catch (_) {}
        ['ip','proxy','autoConnect','alwaysReconnect','reconnect','logixyLaunch','lockConnect','serversList']
            .forEach(function (key) { url.searchParams.delete(key); });
        window.history.replaceState(null, '', url.href);
    }
    if (url.href !== window.location.href) window.history.replaceState(null, '', url.href);
    var Native = window.WebSocket;
    window.WebSocket = new Proxy(Native, {
        construct: function (target, args, newTarget) {
            var socket = Reflect.construct(target, args, newTarget);
            try {
                var endpoint = new URL(args[0], window.location.href);
                if (endpoint.origin.replace(/^ws/, 'http') === window.location.origin &&
                    (endpoint.pathname === '/api/vm/net/socket' || endpoint.pathname === '/webplay/api/vm/net/socket')) {
                    socket.addEventListener('message', function (event) {
                        if (typeof event.data === 'string' && event.data.indexOf('proxy-shutdown:LOGIXY_TAKEOVER:') === 0) {
                            try { window.sessionStorage.removeItem('reconnectOptions'); } catch (_) {}
                            window.location.replace('/webplay/client/?logixy=taken-over');
                        }
                    });
                }
            } catch (_) {}
            return socket;
        }
    });
})();
