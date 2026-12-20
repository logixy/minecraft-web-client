// Resume game audio only during a genuine browser interaction; never force user volume.
(function () {
    'use strict';
    var contexts = new Set();
    var NativeContext = window.AudioContext || window.webkitAudioContext;
    if (!NativeContext) return;
    var WrappedContext = new Proxy(NativeContext, {
        construct: function (target, args, newTarget) {
            var context = Reflect.construct(target, args, newTarget);
            contexts.add(context);
            context.addEventListener('statechange', function () {
                if (context.state === 'closed') contexts.delete(context);
            });
            return context;
        }
    });
    if (window.AudioContext) window.AudioContext = WrappedContext;
    if (window.webkitAudioContext) window.webkitAudioContext = WrappedContext;
    function unlock(event) {
        if (!event.isTrusted) return;
        contexts.forEach(function (context) {
            if (context.state === 'suspended' || context.state === 'interrupted') {
                var result = context.resume();
                if (result && result.catch) result.catch(function () {});
            }
        });
    }
    ['pointerdown', 'touchend', 'keydown'].forEach(function (name) {
        window.addEventListener(name, unlock, { capture: true, passive: true });
    });
})();
