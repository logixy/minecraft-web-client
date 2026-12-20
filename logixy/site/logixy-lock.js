// b24mc: причина, если браузер запрещает захват мыши (Pointer Lock), и диагностика в консоли.
// Подключается в <head> клиента (prepare-client.sh) до кода клиента. Сам клиент ошибку SecurityError глотает —
// игрок видит только, что мышь «не привязывается».
// Частая причина: вкладку открыли из встроенного окна сайта (фрейм с sandbox без allow-pointer-lock
// и без allow-popups-to-escape-sandbox) — вкладка наследует песочницу. Другая — встроенное окно приложения
// (например, десктопного Битрикс24) или политика браузера запрещает захват.
// Ссылки здесь нет: билет автовхода уже израсходован этой вкладкой. Новую ссылку даёт сайт (окно «Откройте игру
// в обычном браузере»). В консоль — строки [logixy] с ошибкой браузера и флагами окружения, их присылает игрок.
(function () {
	'use strict';
	var shown = false;

	function isSandboxError(err) {
		return /sandbox|allow-pointer-lock/i.test(String(err && (err.name + ' ' + err.message)));
	}

	function env(extra) {
		var o = {
			inFrame: window.top !== window,
			hasOpener: !!window.opener,
			origin: window.origin,
			hasFocus: document.hasFocus(),
			visibility: document.visibilityState,
			pointerLockElement: document.pointerLockElement ? document.pointerLockElement.tagName : null,
			userActivation: navigator.userActivation ? { isActive: navigator.userActivation.isActive, hasBeenActive: navigator.userActivation.hasBeenActive } : null,
			ua: navigator.userAgent
		};
		for (var k in extra) {
			o[k] = extra[k];
		}
		try {
			return JSON.stringify(o);
		} catch (e) {
			return String(o);
		}
	}

	function show(sandbox) {
		if (shown || !document.body) {
			return;
		}
		shown = true;
		var box = document.createElement('div');
		box.id = 'b24mc-lock-hint';
		box.setAttribute('role', 'status');
		box.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483647;'
			+ 'max-width:520px;width:calc(100% - 32px);box-sizing:border-box;padding:10px 36px 10px 14px;border-radius:8px;'
			+ 'background:rgba(31,35,41,.92);color:#fff;font:13px/1.4 system-ui,-apple-system,Segoe UI,Arial,sans-serif;'
			+ 'border:1px solid #e0a030';
		box.textContent = sandbox
			? 'Браузер не даёт захватить мышь: вкладка открыта из встроенного окна сайта. '
				+ 'Откройте игру в обычном окне браузера — ссылку даёт сайт по кнопке «Играть в браузере».'
			: 'Браузер не даёт захватить мышь в этом окне (встроенное окно приложения или настройки браузера). '
				+ 'Откройте игру в обычном окне Chrome или Edge.';
		var close = document.createElement('button');
		close.type = 'button';
		close.textContent = '×';
		close.setAttribute('aria-label', 'Закрыть');
		close.style.cssText = 'position:absolute;top:4px;right:6px;border:0;background:none;color:#fff;font:18px/1 inherit;cursor:pointer;padding:4px';
		close.addEventListener('click', function (e) {
			e.stopPropagation();
			box.remove();
		});
		box.appendChild(close);
		// Клики по подсказке не должны уходить в игру.
		['mousedown', 'pointerdown', 'click'].forEach(function (t) {
			box.addEventListener(t, function (e) { e.stopPropagation(); });
		});
		document.body.appendChild(box);
	}

	console.info('[logixy] lock env:', env({ api: !!(window.Element && Element.prototype.requestPointerLock) }));

	var proto = window.Element && Element.prototype;
	var orig = proto && proto.requestPointerLock;
	if (!orig) {
		return;
	}

	// Каждый запрос клиента: отказ из-за песочницы или отказ при клике игрока (есть жест) — показать причину.
	// Проверки при загрузке нет: в окне с фокусом она могла бы на миг захватить мышь. Не показываем на
	// WrongDocumentError (нет фокуса), NotSupportedError (клиент сам повторит без unadjustedMovement) и
	// «пользователь только что нажал Esc». В консоль пишем каждый отказ.
	function onError(err, gesture, how) {
		var sandbox = isSandboxError(err);
		console.warn('[logixy] pointer lock refused (' + how + '):', String(err && err.name) + ': ' + String(err && err.message),
			env({ gesture: gesture, sandbox: sandbox }));
		if (sandbox) {
			show(true);
		} else if (gesture && (err.name === 'SecurityError' || err.name === 'NotAllowedError') && !/exited/i.test(String(err.message))) {
			show(false);
		}
	}
	proto.requestPointerLock = function () {
		var gesture = !navigator.userActivation || navigator.userActivation.isActive;
		var r;
		try {
			r = orig.apply(this, arguments);
		} catch (err) {
			onError(err, gesture, 'throw');
			throw err;
		}
		if (r && r.then) {
			r.then(null, function (err) { onError(err, gesture, 'promise'); });
		}
		return r;
	};
	document.addEventListener('pointerlockerror', function () {
		console.warn('[logixy] pointerlockerror — браузер отклонил захват мыши', env({}));
	});
	document.addEventListener('pointerlockchange', function () {
		console.info('[logixy] pointerlockchange:', document.pointerLockElement ? 'мышь захвачена' : 'мышь отпущена');
	});
})();
