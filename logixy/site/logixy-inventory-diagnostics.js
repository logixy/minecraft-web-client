// Bounded inventory lifecycle/response observations; never reads items, packets or event targets.
(function (root,factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixyInventoryDiagnostics=api;api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    var KEY='logixy.webplay.inventory.pending.v1';
    var MARKER='inventory-interaction-pending-v1';
    function install(win) {
        var disposed=false, current=null, interacted=false, count=0, last={};
        var probe=null, interval=null;
        function now() { return win.performance.now(); }
        function report(kind,message) {
            if (disposed || count>=12 || typeof win.logixyReportClientIssue!=='function') return;
            var time=now();
            if (last[kind]!==undefined && time-last[kind]<1000) return;
            last[kind]=time;count++;
            try { win.logixyReportClientIssue(kind,message); } catch (_) {}
        }
        function removeMarker() {
            try { win.sessionStorage.removeItem(KEY); } catch (_) {}
        }
        try {
            if (win.sessionStorage.getItem(KEY)===MARKER) {
                removeMarker();
                report('inventory-previous-pending',
                    'Previous inventory interaction did not reach an observed frame; possible navigation, reload or stall');
            }
        } catch (_) {}
        function topInventory() {
            var stack=win.activeModalStack, top=stack && stack[stack.length-1];
            return top && typeof top.reactType==='string' && top.reactType.indexOf('player_win:')===0 ? top : null;
        }
        function check() {
            if (disposed) return;
            var top=topInventory();
            if (top===current) return;
            if (current) report('inventory-close','Inventory modal no longer on top');
            current=top;interacted=false;
            if (current) report('inventory-open','Inventory modal on top');
        }
        function cancelProbe() {
            if (!probe) return;
            if (probe.timer!==null) win.clearTimeout(probe.timer);
            if (probe.frame!==null) win.cancelAnimationFrame(probe.frame);
            probe=null;removeMarker();
        }
        function slow(p) {
            if (disposed || probe!==p || p.slow || win.document.hidden || now()-p.started<=2000) return;
            p.slow=true;
            report('inventory-response-delayed','Inventory interaction response exceeded 2000 ms');
        }
        function interact(event) {
            if (disposed || !event.isTrusted) return;
            check();
            if (!current || win.document.hidden) return;
            if (!interacted) {
                interacted=true;
                report('inventory-interaction',event.type==='dragstart' ?
                    'Inventory first interaction: drag' : 'Inventory first interaction: click');
            }
            if (event.type!=='pointerdown' || probe || count>=12) return;
            var p={started:now(),timer:null,frame:null,slow:false};
            probe=p;
            try { win.sessionStorage.setItem(KEY,MARKER); } catch (_) {}
            // Both callbacks are scheduled before the native event handler, without altering the event.
            p.timer=win.setTimeout(function () {
                if (disposed || probe!==p) return;
                p.timer=null;slow(p);
            },0);
            p.frame=win.requestAnimationFrame(function () {
                if (disposed || probe!==p) return;
                p.frame=null;slow(p);cancelProbe();
            });
        }
        function visibility() { if (win.document.hidden) cancelProbe(); }
        win.addEventListener('pointerdown',interact,true);
        win.addEventListener('dragstart',interact,true);
        win.document.addEventListener('visibilitychange',visibility);
        interval=win.setInterval(check,500);
        check();
        return function () {
            disposed=true;
            win.clearInterval(interval);cancelProbe();
            win.removeEventListener('pointerdown',interact,true);
            win.removeEventListener('dragstart',interact,true);
            win.document.removeEventListener('visibilitychange',visibility);
        };
    }
    return {install:install};
});
