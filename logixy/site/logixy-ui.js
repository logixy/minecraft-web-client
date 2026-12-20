(function (root,factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixyUiFixes=api;api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    function inventoryModal(stack) {
        var top=stack && stack.length && stack[stack.length-1];
        var type=top && top.reactType;
        return typeof type==='string' && type.indexOf('player_win:')===0;
    }
    function installFocus(win) {
        var armed=false, held=false, saved, savedState, timer=null, hint=null;
        var disposed=false, generation=0, pending=null;
        function canvas() {
            return win.appViewer?.backend?.renderer?.domElement ||
                win.world?.renderer?.domElement || win.document.querySelector('canvas');
        }
        function hideHint() { if (hint) { hint.remove();hint=null; } }
        function restore() {
            if (timer!==null) win.clearTimeout(timer);
            timer=null;
            if (armed && savedState) savedState.preventEscapeMenu=saved;
            armed=false;savedState=null;
        }
        function request() {
            if (disposed || pending!==null || (win.activeModalStack || []).length || win.document.pointerLockElement) return;
            var target=canvas();
            if (!target || !target.requestPointerLock) { showHint();return; }
            var attempt={generation:generation};
            pending=attempt;
            function failed() {
                if (disposed || generation!==attempt.generation || pending!==attempt) return;
                pending=null;showHint();
            }
            try {
                if (!target.hasAttribute('tabindex')) target.tabIndex=-1;
                target.focus({preventScroll:true});
                var result=target.requestPointerLock();
                if (result && result.catch) result.catch(failed);
            } catch (_) { failed(); }
        }
        function showHint() {
            if (disposed || win.document.pointerLockElement || (win.activeModalStack || []).length || hint) return;
            hint=win.document.createElement('button');
            hint.textContent='Кликните, чтобы вернуться к обзору';
            hint.style.cssText='position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;'+
                'padding:10px 16px;border:1px solid #779b7d;border-radius:8px;background:#14251fee;color:#e5efdf;font:14px system-ui';
            hint.addEventListener('pointerdown',function (event) { event.stopPropagation(); });
            // The native window mousedown handler also requests lock; avoid two requests per click.
            hint.addEventListener('mousedown',function (event) { event.stopPropagation(); });
            hint.addEventListener('click',function (event) {
                event.stopPropagation();
                if (!event.isTrusted || disposed) return;
                hideHint();request();
            });
            win.document.body.appendChild(hint);
        }
        function keydown(event) {
            if (event.code!=='Escape' || !event.isTrusted) return;
            if (held && event.repeat) { event.stopImmediatePropagation();return; }
            generation++;pending=null;
            if (!inventoryModal(win.activeModalStack)) {
                restore();hideHint();return; // A fresh Escape in normal gameplay still opens the native pause menu.
            }
            var state=win.appViewer?.rendererState;
            if (!state) return;
            held=true;
            if (armed && savedState!==state) restore();
            if (!armed) { saved=state.preventEscapeMenu;savedState=state;armed=true; }
            state.preventEscapeMenu=true;
            hideHint();
            if (timer!==null) win.clearTimeout(timer);
            timer=win.setTimeout(restore,500);
            // Let the client's own Escape handler close the inventory exactly once.
            // Do not suppress the browser's Escape safety gesture or retry denied locks automatically.
            var current=generation;
            // Native modal closure is synchronous. Do not defer to a frame and lose activation.
            // Escape may still be denied by the browser; only a new trusted click may retry.
            win.queueMicrotask(function () {
                if (disposed || current!==generation || !armed || (win.activeModalStack || []).length) return;
                request();
            });
        }
        function keyup(event) { if (event.code==='Escape') held=false; }
        function reset() { held=false;generation++;pending=null;restore();hideHint(); }
        function pointerChange() {
            if (win.document.pointerLockElement) { pending=null;hideHint(); }
        }
        function pointerError() {
            if (pending===null) return;
            pending=null;showHint();
        }
        win.addEventListener('keydown',keydown,true);
        win.addEventListener('keyup',keyup,true);
        win.addEventListener('blur',reset);
        win.document.addEventListener('pointerlockchange',pointerChange);
        win.document.addEventListener('pointerlockerror',pointerError);
        return function () {
            disposed=true;reset();
            win.removeEventListener('keydown',keydown,true);win.removeEventListener('keyup',keyup,true);
            win.removeEventListener('blur',reset);
            win.document.removeEventListener('pointerlockchange',pointerChange);
            win.document.removeEventListener('pointerlockerror',pointerError);
        };
    }
    function installTakeover(win) {
        if (new URL(win.location.href).searchParams.get('logixy')==='taken-over') {
            // No ip/proxy/autoConnect parameters here: the old tab must remain disconnected.
            try { win.sessionStorage.removeItem('reconnectOptions'); } catch (_) {}
            function notice() {
                var box=win.document.createElement('section');
                box.style.cssText='position:fixed;inset:0;z-index:2147483647;background:#14251ff5;display:grid;place-items:center;'+
                    'font:16px/1.6 system-ui;color:#e9f1e4';
                var card=win.document.createElement('div');card.style.cssText='max-width:480px;padding:24px';
                var title=win.document.createElement('h2');title.textContent='Игра продолжена на другом устройстве';
                var text=win.document.createElement('p');text.textContent='Эта вкладка отключена, чтобы два браузера не переподключались по очереди.';
                var button=win.document.createElement('button');button.textContent='Вернуть игру сюда';
                button.style.cssText='background:#a2d18a;color:#14251f;padding:12px 18px;border:0;border-radius:8px;font:inherit;cursor:pointer';
                button.onclick=function () { win.location.replace('/webplay/'); };
                card.append(title,text,button);box.appendChild(card);win.document.body.appendChild(box);
            }
            if (win.document.readyState==='loading') win.document.addEventListener('DOMContentLoaded',notice,{once:true});
            else notice();
        }
        var Native=win.WebSocket;
        win.WebSocket=new Proxy(Native,{
            construct:function (target,args,newTarget) {
                var socket=Reflect.construct(target,args,newTarget);
                try {
                    var url=new URL(args[0],win.location.href);
                    if (url.origin.replace(/^ws/,'http')===win.location.origin &&
                        (url.pathname==='/api/vm/net/socket' || url.pathname==='/webplay/api/vm/net/socket')) {
                        socket.addEventListener('message',function (event) {
                            if (typeof event.data==='string' && event.data.indexOf('proxy-shutdown:LOGIXY_TAKEOVER:')===0) {
                                try { win.sessionStorage.removeItem('reconnectOptions'); } catch (_) {}
                                win.location.replace('/webplay/client/?logixy=taken-over');
                            }
                        });
                    }
                } catch (_) {}
                return socket;
            }
        });
    }
    function install(win) { installTakeover(win);return installFocus(win); }
    return {inventoryModal:inventoryModal,installFocus:installFocus,installTakeover:installTakeover,install:install};
});
