// b24mc: исправления исходящих пакетов клиента для 26.1 — «взаимодействие с сущностью» (правый клик по лодке,
// вагонетке, животному…), высадка из транспорта (см. dismount ниже) и клик в окне (протягивание, см. fixWindowClick).
//
// В протоколе 26.1 пакет use_entity — только «использовать»: { target, hand, location (точка на сущности), sneaking };
// удар — отдельный пакет attack. Модуль мыши клиента (minecraft-web-client v3.3.0, mineflayer-mouse) пишет по-старому
// два пакета без location: { target, mouse: 2, x, y, z, … } и { target, mouse: 0, … }. Сериализатор на них падает
// («SizeOf error … reading 'x'»), исходящий поток клиента ломается — игрок «вылетает» (на сервере Disconnected или
// Timed out). Поэтому посадка в лодку/вагонетку кикала на любом устройстве.
//
// Здесь — обёртка над bot._client.write: старый пакет переводится в формат 26.1. Пара «mouse 2 + mouse 0» по одной
// сущности — это один клик (у ванильного клиента 26.1 — один пакет), второй пакет отбрасывается, иначе сервер
// обработал бы клик дважды (две морковки свинье, два красителя овце). Пакеты, где location уже есть (mineflayer),
// не трогаются. Если когда-нибудь клиент начнёт писать правильно — обёртка просто ничего не меняет.
(function () {
	'use strict';
	var MARK = '__b24mcUseEntityFix';
	var PAIR_MS = 100;

	// Высадка: mineflayer (bot.dismount, его клиент зовёт по Shift в транспорте) для 26.1 шлёт
	// player_input { inputs: { jump: true } } — сервер считает это прыжком, и из лодки/вагонетки не выйти.
	// В 26.1 выход — зажатый Shift (inputs.shift). Шлём shift на ~2 тика и отпускаем, сохраняя прочие клавиши.
	function isDismount(params) {
		var inputs = params && params.inputs;
		if (!inputs || inputs.jump !== true) {
			return false;
		}
		for (var k in inputs) {
			if (k !== 'jump') {
				return false;
			}
		}
		return true;
	}

	function controls(shift) {
		var bot = window.bot;
		var get = function (c) {
			try {
				return !!(bot && bot.getControlState(c));
			} catch (e) {
				return false;
			}
		};
		return {
			forward: get('forward'), backward: get('back'), left: get('left'), right: get('right'),
			jump: false, shift: shift, sprint: get('sprint'),
		};
	}

	function dismount(client) {
		var write = client.__b24mcWrite;
		write.call(client, 'player_input', { inputs: controls(true) });
		setTimeout(function () {
			if (!client.ended) {
				write.call(client, 'player_input', { inputs: controls(false) });
			}
		}, 120);
	}

	// Клик в окне (window_click). В 26.1 предметы в нём — «хешированные» (option<HashedSlot>: itemId, itemCount,
	// components, removeComponents), пустой слот — отсутствие значения. Инвентарь клиента v3.3.0 для протягивания
	// (mode 5 — раскладка с зажатой ЛКМ/ПКМ, на телефоне — протягивание пальцем), двойного клика (mode 6) и выброса
	// за окно пишет пустой курсор по-старому — { present: false }. Сериализатор на нём падает («SizeOf error …
	// reading 'length'»), исходящий поток клиента ломается, и сервер отключает игрока (Timed out). Обычный клик пишет
	// пустой слот как { itemCount: 0, … } без itemId — уходит «воздух ×0»; приводим и его к пустому слоту, как у ванили.
	function isEmptyItem(item) {
		return item == null || item.present === false || !(item.itemCount > 0) || item.itemId == null;
	}

	function hashedItem(item) {
		if (isEmptyItem(item)) {
			return undefined;
		}
		return {
			itemId: item.itemId,
			itemCount: item.itemCount,
			components: Array.isArray(item.components) ? item.components : [],
			removeComponents: Array.isArray(item.removeComponents) ? item.removeComponents : [],
		};
	}

	function fixWindowClick(params) {
		if (!params || typeof params !== 'object') {
			return params;
		}
		var out = {};
		for (var k in params) {
			out[k] = params[k];
		}
		out.changedSlots = (Array.isArray(params.changedSlots) ? params.changedSlots : []).map(function (s) {
			return { location: s.location, item: hashedItem(s.item) };
		});
		out.cursorItem = hashedItem(params.cursorItem);
		return out;
	}

	function fix(client) {
		if (!client || typeof client.write !== 'function' || client[MARK]) {
			return;
		}
		client[MARK] = true;
		var write = client.write;
		client.__b24mcWrite = write;
		var last = null; // { target, at } последнего переведённого mouse 2
		client.write = function (name, params) {
			if (name === 'player_input' && isDismount(params)) {
				return dismount(this);
			}
			if (name === 'window_click') {
				return write.call(this, name, fixWindowClick(params));
			}
			if (name !== 'use_entity' || !params || params.location !== undefined || params.mouse === undefined) {
				return write.apply(this, arguments);
			}
			var now = Date.now();
			if (params.mouse === 1) {
				return write.call(this, 'attack', { entityId: params.target });
			}
			if (params.mouse === 0 && last && last.target === params.target && now - last.at < PAIR_MS) {
				last = null;
				return;
			}
			var loc = params.mouse === 2
				? { x: +params.x || 0, y: +params.y || 0, z: +params.z || 0 }
				: { x: 0, y: 0, z: 0 };
			last = params.mouse === 2 ? { target: params.target, at: now } : null;
			return write.call(this, 'use_entity', {
				target: params.target,
				hand: params.hand || 0,
				location: loc,
				sneaking: !!params.sneaking,
			});
		};
	}

	// ---------------------------------------------------------------------------------------------------------------
	// Лодка. В 26.1 движение лодки считает клиент того, кто ею правит: он шлёт серверу vehicle_move (позиция и поворот)
	// и steer_boat (вёсла), сервер только проверяет. Клиент v3.3.0 умеет это только для 1.17.1 (и только для сущности
	// «boat»), для 26.1 он каждый тик шлёт vehicle_move с неизменной позицией — лодка стоит. Здесь — физика лодки по
	// ванильным формулам (AbstractBoat: floatBoat, controlBoat, move с коллизиями блоков): на каждом тике клиента
	// (physicsTickBegin) двигаем bot.vehicle, а vehicle_move с новой позицией клиент отправит сам в том же тике.
	// Управление — те же forward/back/left/right, что от клавиатуры и сенсорного джойстика.
	var DEG = Math.PI / 180;
	var BOAT_W = 1.375;
	var BOAT_H = 0.5625;
	var WATERY = { water: 1, bubble_column: 1, kelp: 1, kelp_plant: 1, seagrass: 1, tall_seagrass: 1 };

	function isBoat(e) {
		return !!(e && e.name && /(^|_)(boat|raft)$/.test(e.name));
	}

	function makeVec(bot, x, y, z) {
		var V = bot.entity.position.constructor;
		return new V(x, y, z);
	}

	function blockAt(bot, x, y, z) {
		try {
			return bot.blockAt(makeVec(bot, x, y, z), false);
		} catch (e) {
			return null;
		}
	}

	// Высота воды в блоке (0 — воды нет): источник 8/9, течение по уровню, падающая/под водой — 1.
	function fluidHeight(bot, b) {
		if (!b) {
			return 0;
		}
		var props = {};
		try {
			props = b.getProperties ? b.getProperties() : {};
		} catch (e) {
			props = {};
		}
		if (!WATERY[b.name] && props.waterlogged !== true && props.waterlogged !== 'true') {
			return 0;
		}
		var above = blockAt(bot, b.position.x, b.position.y + 1, b.position.z);
		if (above && (WATERY[above.name] || (above.getProperties && above.getProperties().waterlogged === true))) {
			return 1;
		}
		var level = b.name === 'water' ? Number(props.level || 0) : 0;
		if (level >= 8) {
			return 1;
		}
		return (8 - level) / 9;
	}

	function solidBoxes(bot, x0, y0, z0, x1, y1, z1) {
		var out = [];
		for (var x = Math.floor(x0); x <= Math.floor(x1); x++) {
			for (var y = Math.floor(y0) - 1; y <= Math.floor(y1); y++) {
				for (var z = Math.floor(z0); z <= Math.floor(z1); z++) {
					var b = blockAt(bot, x, y, z);
					if (!b) {
						// мир не загружен — считаем стеной
						out.push([x, y, z, x + 1, y + 1, z + 1]);
						continue;
					}
					if (b.boundingBox !== 'block' || !b.shapes) {
						continue;
					}
					for (var i = 0; i < b.shapes.length; i++) {
						var s = b.shapes[i];
						out.push([x + s[0], y + s[1], z + s[2], x + s[3], y + s[4], z + s[5]]);
					}
				}
			}
		}
		return out;
	}

	// Сдвиг по оси с упором в блоки (как Shapes.collide): ось 0 — x, 1 — y, 2 — z.
	function clipAxis(box, boxes, axis, d) {
		var a = (axis + 1) % 3;
		var b = (axis + 2) % 3;
		for (var i = 0; i < boxes.length; i++) {
			var o = boxes[i];
			if (o[a + 3] <= box[a] + 1e-7 || o[a] >= box[a + 3] - 1e-7 || o[b + 3] <= box[b] + 1e-7 || o[b] >= box[b + 3] - 1e-7) {
				continue;
			}
			if (d > 0 && o[axis] >= box[axis + 3] - 1e-7) {
				d = Math.min(d, o[axis] - box[axis + 3]);
			} else if (d < 0 && o[axis + 3] <= box[axis] + 1e-7) {
				d = Math.max(d, o[axis + 3] - box[axis]);
			}
		}
		return d;
	}

	function boatBox(p) {
		var h = BOAT_W / 2;
		return [p.x - h, p.y, p.z - h, p.x + h, p.y + BOAT_H, p.z + h];
	}

	function moveWithCollisions(bot, p, v) {
		var box = boatBox(p);
		var boxes = solidBoxes(bot, Math.min(box[0], box[0] + v.x) - 1, Math.min(box[1], box[1] + v.y),
			Math.min(box[2], box[2] + v.z) - 1, Math.max(box[3], box[3] + v.x) + 1, Math.max(box[4], box[4] + v.y) + 1,
			Math.max(box[5], box[5] + v.z) + 1);
		var dy = clipAxis(box, boxes, 1, v.y);
		box[1] += dy; box[4] += dy;
		// как в Minecraft: сначала большая горизонтальная ось
		var order = Math.abs(v.x) < Math.abs(v.z) ? [2, 0] : [0, 2];
		var res = { x: 0, y: dy, z: 0 };
		for (var i = 0; i < 2; i++) {
			var ax = order[i];
			var want = ax === 0 ? v.x : v.z;
			var d = clipAxis(box, boxes, ax, want);
			box[ax] += d; box[ax + 3] += d;
			res[ax === 0 ? 'x' : 'z'] = d;
		}
		return {
			x: p.x + res.x, y: p.y + res.y, z: p.z + res.z,
			hitX: res.x !== v.x, hitY: res.y !== v.y, hitZ: res.z !== v.z, onGround: v.y < 0 && res.y !== v.y,
		};
	}

	function boatStatus(bot, p) {
		var box = boatBox(p);
		// под водой: вода над верхом лодки
		var topY = Math.floor(box[4] + 0.001);
		var under = false;
		var waterLevel = -Infinity;
		var inWater = false;
		for (var x = Math.floor(box[0]); x < Math.ceil(box[3]); x++) {
			for (var z = Math.floor(box[2]); z < Math.ceil(box[5]); z++) {
				var t = blockAt(bot, x, topY, z);
				var th = fluidHeight(bot, t);
				if (th > 0 && topY + th > box[4] + 0.001) {
					under = true;
				}
				for (var y = Math.floor(box[1]); y < Math.ceil(box[1] + 0.001); y++) {
					var h = fluidHeight(bot, blockAt(bot, x, y, z));
					if (h > 0) {
						waterLevel = Math.max(waterLevel, y + h);
						if (box[1] < y + h) {
							inWater = true;
						}
					}
				}
			}
		}
		if (under) {
			return { status: 'UNDER_WATER', waterLevel: waterLevel };
		}
		if (inWater) {
			return { status: 'IN_WATER', waterLevel: waterLevel };
		}
		// трение о землю под лодкой
		var fy = Math.floor(box[1] - 0.001);
		var sum = 0;
		var n = 0;
		for (var gx = Math.floor(box[0]); gx < Math.ceil(box[3]); gx++) {
			for (var gz = Math.floor(box[2]); gz < Math.ceil(box[5]); gz++) {
				var g = blockAt(bot, gx, fy, gz);
				if (g && g.boundingBox === 'block' && g.shapes && g.shapes.some(function (s) { return fy + s[4] >= box[1] - 0.01; })) {
					sum += /blue_ice/.test(g.name) ? 0.989 : /ice/.test(g.name) ? 0.98 : /slime/.test(g.name) ? 0.8 : 0.6;
					n++;
				}
			}
		}
		if (n > 0) {
			return { status: 'ON_LAND', landFriction: sum / n };
		}
		return { status: 'IN_AIR' };
	}

	function boatPhysics(bot) {
		if (bot.__b24mcBoat || typeof bot.on !== 'function' || typeof bot.blockAt !== 'function') {
			return;
		}
		var st = bot.__b24mcBoat = { id: null, vel: { x: 0, y: 0, z: 0 }, dRot: 0, last: null, paddles: '' };
		var controls = function (c) {
			try {
				return !!bot.getControlState(c);
			} catch (e) {
				return false;
			}
		};
		var controlled = function () {
			var v = bot.vehicle;
			return !!(v && isBoat(v) && bot.entity && v.passengers && v.passengers[0] && v.passengers[0].id === bot.entity.id);
		};
		bot.on('physicsTickBegin', function () {
			try {
				if (!controlled()) {
					st.id = null;
					return;
				}
				var v = bot.vehicle;
				if (st.id !== v.id) {
					st.id = v.id;
					st.vel = { x: 0, y: 0, z: 0 };
					st.dRot = 0;
					st.last = null;
				}
				var p = v.position;
				if (!bot.blockAt(p, false)) {
					return; // чанк не загружен
				}
				var s = boatStatus(bot, p);
				// floatBoat
				var g = -0.04;
				var buoy = 0;
				var inv = 0.05;
				if (st.last === 'IN_AIR' && s.status !== 'IN_AIR' && s.status !== 'ON_LAND' && s.status !== 'UNDER_WATER') {
					p.y = s.waterLevel - BOAT_H + 0.101;
					st.vel.y = 0;
					s.status = 'IN_WATER';
				} else {
					if (s.status === 'IN_WATER') {
						buoy = (s.waterLevel - p.y) / BOAT_H;
						inv = 0.9;
					} else if (s.status === 'UNDER_WATER') {
						buoy = 0.01;
						inv = 0.45;
					} else if (s.status === 'IN_AIR') {
						inv = 0.9;
					} else if (s.status === 'ON_LAND') {
						inv = s.landFriction / 2;
					}
					st.vel.x *= inv;
					st.vel.z *= inv;
					st.vel.y += g;
					st.dRot *= inv;
					if (buoy > 0) {
						st.vel.y = (st.vel.y + buoy * 0.06153846) * 0.75;
					}
				}
				st.last = s.status;
				// controlBoat
				var up = controls('forward');
				var down = controls('back');
				var left = controls('left');
				var right = controls('right');
				var f = 0;
				if (left) {
					st.dRot -= 1;
				}
				if (right) {
					st.dRot += 1;
				}
				if (right !== left && !up && !down) {
					f += 0.005;
				}
				var yRot = 180 - (v.yaw || 0) / DEG + st.dRot; // градусы Minecraft
				if (up) {
					f += 0.04;
				}
				if (down) {
					f -= 0.005;
				}
				st.vel.x += Math.sin(-yRot * DEG) * f;
				st.vel.z += Math.cos(yRot * DEG) * f;
				var paddles = String((right && !left) || up) + String((left && !right) || up);
				if (paddles !== st.paddles) {
					st.paddles = paddles;
					bot._client.write('steer_boat', { leftPaddle: (right && !left) || up, rightPaddle: (left && !right) || up });
				}
				// поворот лодки и игрока вместе с ней
				v.yaw = ((((180 - yRot) * DEG) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
				if (st.dRot !== 0 && bot.entity) {
					bot.entity.yaw = (((bot.entity.yaw - st.dRot * DEG) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
					// клиент держит угол ещё и в градусах (по нему считает относительный поворот при телепорте/высадке)
					var yd = bot.entity.yawDegrees;
					if (yd !== undefined && yd !== null && typeof yd.constructor === 'function') {
						bot.entity.yawDegrees = new yd.constructor(yd.valueOf() + st.dRot);
					}
				}
				var m = moveWithCollisions(bot, p, st.vel);
				if (m.hitX) {
					st.vel.x = 0;
				}
				if (m.hitZ) {
					st.vel.z = 0;
				}
				if (m.hitY) {
					st.vel.y = 0;
				}
				v.position.set(m.x, m.y, m.z);
				v.onGround = m.onGround;
				// пока правим лодкой, пакеты её движения от сервера не доходят (см. ниже) — позиция «как у сервера»
				// для коллизии (entityCollision) берётся из нашей же физики, иначе после выхода она осталась бы старой
				if (bot.__b24mcSolid && bot.__b24mcSolid.srv) {
					bot.__b24mcSolid.srv[v.id] = { x: m.x, y: m.y, z: m.z };
				}
				bot.emit('entityMoved', v);
			} catch (e) {
				if (!st.warned) {
					st.warned = true;
					console.warn('[b24mc] boat physics error', e);
				}
			}
		});
		// Поправка от сервера (vehicle_move) — клиент сам ставит позицию, сбрасываем скорость.
		bot._client.on('vehicle_move', function () {
			st.vel = { x: 0, y: 0, z: 0 };
		});
		// Сервер рассылает позицию лодки и её водителю — с задержкой; у ванильного клиента лодку, которой он правит,
		// эти пакеты не двигают. Иначе лодку дёргало бы назад.
		var emit = bot._client.emit;
		var MOVES = { rel_entity_move: 1, entity_move_look: 1, entity_look: 1, entity_teleport: 1, sync_entity_position: 1, entity_velocity: 1 };
		bot._client.emit = function (name, data) {
			if (MOVES[name] && data && st.id !== null && data.entityId === st.id && controlled()) {
				return false;
			}
			return emit.apply(this, arguments);
		};
	}

	// ---------------------------------------------------------------------------------------------------------------
	// Лодки и вагонетки — твёрдые (как в ванилле): на них можно стоять. Физика игрока в клиенте сталкивается только
	// с блоками: формы блока она берёт по id состояния (world.getBlockStateId → кэш форм по id, при промахе
	// getBlock(pos).shapes). Без коллизии игрок на лодке проваливается, сервер (у него лодка твёрдая) возвращает его
	// назад — игрока «дёргает». Здесь на время шага физики игрока (от physicsTickBegin до entityPhysicsTick) клеткам,
	// где есть лодка/вагонетка, отдаются поддельные id из небольшого пула; массивы форм под этими id мы обновляем
	// сами каждый тик (кэш хранит ссылку на массив), поэтому кэш не растёт. Свою лодку (в которой сидим) пропускаем.
	var SOLID_ENTITY = /(^|_)(boat|raft|minecart)$/;
	var FAKE_BASE = -1000000;
	var FAKE_POOL = 64;
	var SOLID_TOP_SNAP = 0.01;

	function entityCollision(bot) {
		if (bot.__b24mcSolid || typeof bot.on !== 'function' || !bot.world || typeof bot.world.getBlockStateId !== 'function'
			|| typeof bot.blockAt !== 'function') {
			return;
		}
		var st = bot.__b24mcSolid = { active: false, cells: null, pool: [], srv: {} };
		// Последняя позиция сущностей по данным сервера.
		var c = bot._client;
		var setAbs = function (d) {
			if (d && d.entityId !== undefined && typeof d.x === 'number') {
				st.srv[d.entityId] = { x: d.x, y: d.y, z: d.z };
			}
		};
		var addRel = function (d) {
			var q = d && st.srv[d.entityId];
			if (q) {
				q.x += (d.dX || 0) / 4096;
				q.y += (d.dY || 0) / 4096;
				q.z += (d.dZ || 0) / 4096;
			}
		};
		c.on('spawn_entity', setAbs);
		c.on('entity_teleport', setAbs);
		c.on('sync_entity_position', setAbs);
		c.on('rel_entity_move', addRel);
		c.on('entity_move_look', addRel);
		c.on('entity_destroy', function (d) {
			(d && d.entityIds || []).forEach(function (id) {
				delete st.srv[id];
			});
		});
		c.on('login', function () {
			st.srv = {};
		});
		c.on('respawn', function () {
			st.srv = {};
		});
		for (var i = 0; i < FAKE_POOL; i++) {
			st.pool.push([]);
		}
		var origBlockAt = bot.blockAt;
		var key = function (x, y, z) {
			return x + ',' + y + ',' + z;
		};

		function collect() {
			var me = bot.entity;
			if (!me || !me.position || bot.vehicle) {
				return null;
			}
			var p = me.position;
			var cells = null;
			var n = 0;
			var ents = bot.entities || {};
			for (var id in ents) {
				var e = ents[id];
				if (!e || e === me || !e.position || !e.name || !SOLID_ENTITY.test(e.name)) {
					continue;
				}
				if (Math.abs(e.position.x - p.x) > 5 || Math.abs(e.position.y - p.y) > 5 || Math.abs(e.position.z - p.z) > 5) {
					continue;
				}
				var hw = (e.width || (/minecart/.test(e.name) ? 0.98 : BOAT_W)) / 2;
				var h = e.height || (/minecart/.test(e.name) ? 0.7 : BOAT_H);
				// Позиция — как у сервера (srv), а не та, что досчитал клиент: клиент сам моделирует физику чужих
				// сущностей, и лодка на воде у него «прыгает» на несколько сантиметров. Тогда игрок то проваливается
				// на тик, то оказывается внутри серверной лодки, и сервер каждые 2–3 тика возвращает его назад.
				var sp = st.srv[e.id] || e.position;
				var top = sp.y + h;
				// Ноги чуть ниже верха (округление, высадка сервером «на лодку»): коробка, в которой игрок уже стоит,
				// физику не держит — он провалился бы. Ставим верх по ногам.
				if (p.y < top && p.y > top - SOLID_TOP_SNAP) {
					top = p.y;
				}
				var box = [sp.x - hw, sp.y, sp.z - hw, sp.x + hw, top, sp.z + hw];
				for (var x = Math.floor(box[0]); x <= Math.floor(box[3] - 1e-9); x++) {
					for (var y = Math.floor(box[1]); y <= Math.floor(box[4] - 1e-9); y++) {
						for (var z = Math.floor(box[2]); z <= Math.floor(box[5] - 1e-9); z++) {
							cells = cells || {};
							var k = key(x, y, z);
							var c = cells[k];
							if (!c) {
								if (n >= FAKE_POOL) {
									continue;
								}
								var arr = st.pool[n];
								arr.length = 0;
								var orig = origBlockAt.call(bot, makeVec(bot, x, y, z), false);
								if (orig && orig.shapes) {
									for (var j = 0; j < orig.shapes.length; j++) {
										arr.push(orig.shapes[j]);
									}
								}
								c = cells[k] = { id: FAKE_BASE - n, shapes: arr, orig: orig };
								n++;
							}
							// форма в координатах клетки (может выходить за её пределы — это допустимо)
							c.shapes.push([box[0] - x, box[1] - y, box[2] - z, box[3] - x, box[4] - y, box[5] - z]);
						}
					}
				}
			}
			return cells;
		}

		function wrapWorld() {
			var w = bot.world;
			if (!w || w.__b24mcSolid || typeof w.getBlockStateId !== 'function') {
				return;
			}
			var orig = w.getBlockStateId;
			w.__b24mcSolid = true;
			w.getBlockStateId = function (pos) {
				if (st.active && st.cells && pos) {
					var c = st.cells[key(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z))];
					if (c) {
						return c.id;
					}
				}
				return orig.apply(this, arguments);
			};
		}
		wrapWorld();
		bot.blockAt = function (pos) {
			var b = origBlockAt.apply(this, arguments);
			if (st.active && st.cells && pos) {
				var c = st.cells[key(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z))];
				if (c) {
					var fake = Object.create(b || null);
					fake.shapes = c.shapes;
					fake.boundingBox = 'block';
					if (!b) {
						fake.position = makeVec(bot, Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z));
						fake.type = 0;
						fake.name = 'air';
						fake.getProperties = function () { return {}; };
					}
					return fake;
				}
			}
			return b;
		};
		st.origBlockAt = origBlockAt;
		bot.on('physicsTickBegin', function () {
			try {
				wrapWorld(); // мир пересоздаётся при смене измерения
				st.cells = collect();
				st.active = !!st.cells;
			} catch (e) {
				st.active = false;
			}
		});
		// снимаем до остальных слушателей entityPhysicsTick
		var off = function () {
			st.active = false;
		};
		if (typeof bot.prependListener === 'function') {
			bot.prependListener('entityPhysicsTick', off);
		} else {
			bot.on('entityPhysicsTick', off);
		}
		bot.on('physicsTick', off);
	}

	// ---------------------------------------------------------------------------------------------------------------
	// Сундук лодки изнутри. В ванилле «инвентарь» (E) в лодке с сундуком шлёт серверу entity_action open_inventory
	// (actionId 5), и сервер открывает сундук лодки. Клиент v3.3.0 открывает только свой инвентарь. Снаружи сундук
	// открывается и так: Shift + правый клик по лодке.
	// - Клавиатура: E (KeyE) в лодке с сундуком, пока не открыто окно и фокус не в поле ввода, — вместо своего
	//   инвентаря просим сервер открыть сундук лодки.
	// - Тач (и любой другой путь): если в лодке с сундуком открылся свой инвентарь (оверлей .mc-inv-overlay-side без
	//   окна сервера), просим сервер открыть сундук — его окно откроется поверх.
	var CHEST_VEHICLE = /chest_(boat|raft)$/;

	function inChestVehicle(bot) {
		var v = bot && bot.vehicle;
		return !!(v && v.name && CHEST_VEHICLE.test(v.name) && bot.entity);
	}

	function openVehicleInventory(bot) {
		bot._client.write('entity_action', { entityId: bot.entity.id, actionId: 5, jumpBoost: 0 });
	}

	var vehicleInventoryHooked = false;
	function hookVehicleInventory() {
		if (vehicleInventoryHooked || typeof window.addEventListener !== 'function') {
			return;
		}
		vehicleInventoryHooked = true;
		window.addEventListener('keydown', function (e) {
			try {
				var bot = window.bot;
				if (e.code !== 'KeyE' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !inChestVehicle(bot) || bot.currentWindow) {
					return;
				}
				var a = document.activeElement;
				if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) {
					return;
				}
				if (document.querySelector('.mc-inv-overlay-side')) {
					return; // уже открыт инвентарь — E его закроет, как обычно
				}
				e.preventDefault();
				e.stopImmediatePropagation();
				openVehicleInventory(bot);
			} catch (err) {
				// не мешаем игре
			}
		}, true);
		var shown = false;
		var check = function () {
			try {
				var bot = window.bot;
				var now = !!document.querySelector('.mc-inv-overlay-side');
				if (now && !shown && inChestVehicle(bot) && !bot.currentWindow) {
					setTimeout(function () {
						if (document.querySelector('.mc-inv-overlay-side') && inChestVehicle(window.bot) && !window.bot.currentWindow) {
							openVehicleInventory(window.bot);
						}
					}, 50);
				}
				shown = now;
			} catch (err) {
				// не мешаем игре
			}
		};
		var start = function () {
			if (typeof MutationObserver === 'function' && document.body) {
				new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
			}
		};
		if (document.body) {
			start();
		} else {
			document.addEventListener('DOMContentLoaded', start);
		}
	}

	// ---------------------------------------------------------------------------------------------------------------
	// Кнопка «Сундук» на сенсорном управлении. На телефоне нет ни E, ни Shift+клика: кнопка появляется, когда игрок
	// сидит в лодке с сундуком (открывает её сундук — open_inventory) или смотрит на лодку с сундуком в пределах 3 блоков
	// (открывает её, как Shift + правый клик: use_entity с sneaking). Стоит слева от кнопки «вниз».
	var CHEST_BTN_ID = 'b24mc-chest-btn';
	var REACH = 3;

	function isTouchDevice() {
		try {
			return (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
		} catch (e) {
			return false;
		}
	}

	// Лодка с сундуком под прицелом: луч из глаз по направлению взгляда против коробки лодки.
	function chestBoatAtCursor(bot) {
		if (!bot || !bot.entity || !bot.entities) {
			return null;
		}
		var me = bot.entity;
		var ey = me.position.y + (bot.getControlState && bot.getControlState('sneak') ? 1.27 : 1.62);
		var ex = me.position.x;
		var ez = me.position.z;
		var dx = -Math.sin(me.yaw) * Math.cos(me.pitch);
		var dy = Math.sin(me.pitch);
		var dz = -Math.cos(me.yaw) * Math.cos(me.pitch);
		var best = null;
		var bestT = REACH;
		for (var id in bot.entities) {
			var e = bot.entities[id];
			if (!e || e === me || e === bot.vehicle || !e.position || !CHEST_VEHICLE.test(e.name || '')) {
				continue;
			}
			var hw = (e.width || BOAT_W) / 2;
			var h = e.height || BOAT_H;
			var lo = [e.position.x - hw, e.position.y, e.position.z - hw];
			var hi = [e.position.x + hw, e.position.y + h, e.position.z + hw];
			var o = [ex, ey, ez];
			var d = [dx, dy, dz];
			var t0 = 0;
			var t1 = bestT;
			var hit = true;
			for (var a = 0; a < 3 && hit; a++) {
				if (Math.abs(d[a]) < 1e-9) {
					if (o[a] < lo[a] || o[a] > hi[a]) {
						hit = false;
					}
					continue;
				}
				var ta = (lo[a] - o[a]) / d[a];
				var tb = (hi[a] - o[a]) / d[a];
				if (ta > tb) {
					var tt = ta; ta = tb; tb = tt;
				}
				t0 = Math.max(t0, ta);
				t1 = Math.min(t1, tb);
				if (t0 > t1) {
					hit = false;
				}
			}
			if (hit && t0 < bestT) {
				bestT = t0;
				best = e;
			}
		}
		return best;
	}

	function chestButtonAction(bot) {
		if (!bot || !bot.entity || bot.currentWindow) {
			return;
		}
		if (inChestVehicle(bot)) {
			openVehicleInventory(bot);
			return;
		}
		var e = chestBoatAtCursor(bot);
		if (e) {
			bot._client.write('use_entity', { target: e.id, hand: 0, location: { x: 0, y: 0.3, z: 0 }, sneaking: true });
			try {
				bot.swingArm('right');
			} catch (err) {
				// не важно
			}
		}
	}

	var CHEST_ICON = '<svg viewBox="0 0 16 16" width="26" height="26" shape-rendering="crispEdges" aria-hidden="true">'
		+ '<rect x="1" y="3" width="14" height="11" fill="#9c6b30"/><rect x="1" y="3" width="14" height="1" fill="#4a2f12"/>'
		+ '<rect x="1" y="13" width="14" height="1" fill="#4a2f12"/><rect x="1" y="3" width="1" height="11" fill="#4a2f12"/>'
		+ '<rect x="14" y="3" width="1" height="11" fill="#4a2f12"/><rect x="1" y="7" width="14" height="1" fill="#4a2f12"/>'
		+ '<rect x="7" y="6" width="2" height="3" fill="#c9c9c9"/><rect x="7" y="8" width="2" height="1" fill="#555"/></svg>';

	function chestButton() {
		var b = document.getElementById(CHEST_BTN_ID);
		if (b) {
			return b;
		}
		b = document.createElement('div');
		b.id = CHEST_BTN_ID;
		b.setAttribute('role', 'button');
		b.setAttribute('aria-label', 'Открыть сундук лодки');
		b.innerHTML = CHEST_ICON + '<span>Сундук</span>';
		b.style.cssText = 'position:fixed;z-index:30;display:none;flex-direction:column;align-items:center;justify-content:center;'
			+ 'width:60px;height:60px;border-radius:50%;background:rgba(19,26,51,.72);color:#fff;font:600 11px/1.1 sans-serif;'
			+ 'user-select:none;-webkit-user-select:none;touch-action:none;-webkit-tap-highlight-color:transparent;'
			+ 'left:calc(90vw - 30px - 74px);top:calc(63vh - 30px);box-shadow:0 0 0 1px rgba(255,255,255,.15);';
		var fire = function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (ev.stopImmediatePropagation) {
				ev.stopImmediatePropagation();
			}
			b.style.background = 'rgba(60,80,140,.85)';
			setTimeout(function () {
				b.style.background = 'rgba(19,26,51,.72)';
			}, 150);
			chestButtonAction(window.bot);
		};
		b.addEventListener('touchstart', fire, { passive: false });
		b.addEventListener('mousedown', fire);
		['touchmove', 'touchend', 'click', 'pointerdown', 'pointerup'].forEach(function (t) {
			b.addEventListener(t, function (ev) {
				ev.stopPropagation();
			}, { passive: false });
		});
		document.body.appendChild(b);
		return b;
	}

	var chestButtonHooked = false;
	function hookChestButton() {
		if (chestButtonHooked || !document.body || !isTouchDevice()) {
			return;
		}
		chestButtonHooked = true;
		setInterval(function () {
			try {
				var bot = window.bot;
				var show = !!(bot && bot.entity && !bot.currentWindow && !document.querySelector('.mc-inv-overlay-side')
					&& (inChestVehicle(bot) || chestBoatAtCursor(bot)));
				var b = document.getElementById(CHEST_BTN_ID);
				if (show) {
					chestButton().style.display = 'flex';
				} else if (b) {
					b.style.display = 'none';
				}
			} catch (e) {
				// не мешаем игре
			}
		}, 200);
	}

	// ---------------------------------------------------------------------------------------------------------------
	// Лодки с сундуком и плоты (рисование). Клиент рисует *_chest_boat, bamboo_raft и bamboo_chest_raft моделью
	// обычной лодки (в его таблице «chest_boat → boat», «…_raft» — тоже лодка): у лодки с сундуком нет сундука, плот
	// выглядит как лодка. Сцена three.js доступна из страницы (window.THREE, window.world.entities): раз в 500 мс ищем
	// такие сущности и меняем их модель по ванильной геометрии (пиксели 1/16 блока), с текстурами самого клиента:
	// - сундук (ChestBoatModel/ChestRaftModel): короб 12×8×12, крышка 12×4×12, замок; текстура
	//   textures/entity/chest_boat/<дерево>.png (128×128);
	// - плот (RaftModel): настил 28×20×4 и под ним слой 28×16×4 (texOffs 0,0), корпус лодки клиента прячем; текстура
	//   textures/entity/boat/bamboo.png (128×64), у плота с сундуком — chest_boat/bamboo.png (как в ванилле).
	// В модели клиента лодка лежит вдоль оси x, корма — +x, низ сущности — y 1.125.
	var CHEST_RENDER_NAME = 'b24mc_boat_chest';
	var RAFT_RENDER_NAME = 'b24mc_raft';
	var MODEL_BASE_Y = 1.125;
	var BOAT_FLOOR = 3 / 16; // дно лодки над низом сущности
	var RAFT_DECK = 0.50625; // верх настила плота над низом сущности (ванильная RaftModel)
	var HULL_PARTS = { bottom: 1, front: 1, back: 1, left: 1, right: 1, boat_water_patch: 1 };
	var modelMaterials = {};

	function chestWood(name) {
		var m = /^(.*)_chest_(boat|raft)$/.exec(name || '');
		return m ? m[1] : null;
	}

	function isRaftName(name) {
		return /_raft$/.test(name || '');
	}

	// UV граней коробки по развёртке Minecraft: texOffs (u, v), размеры w (x) × h (y) × d (z), текстура tw × th.
	function cubeUv(T, w, h, d, u, v, tw, th) {
		tw = tw || 128;
		th = th || 128;
		var g = new T.BoxGeometry(w / 16, h / 16, d / 16);
		var rect = function (x, y, rw, rh) {
			var u0 = x / tw;
			var u1 = (x + rw) / tw;
			var v0 = 1 - y / th;
			var v1 = 1 - (y + rh) / th;
			return [u0, v0, u1, v0, u0, v1, u1, v1];
		};
		// порядок граней BoxGeometry: +x, -x, +y, -y, +z, -z
		var faces = [
			rect(u + d + w, v + d, d, h), // +x
			rect(u, v + d, d, h), // -x
			rect(u + d, v, w, d), // +y (верх)
			rect(u + d + w, v, w, d), // -y (низ)
			rect(u + d + w + d, v + d, w, h), // +z
			rect(u + d, v + d, w, h), // -z
		];
		var uv = g.attributes.uv;
		for (var f = 0; f < 6; f++) {
			for (var i = 0; i < 4; i++) {
				uv.setXY(f * 4 + i, faces[f][i * 2], faces[f][i * 2 + 1]);
			}
		}
		uv.needsUpdate = true;
		return g;
	}

	function modelMaterial(T, path, like) {
		if (modelMaterials[path]) {
			return modelMaterials[path];
		}
		var tex = new T.TextureLoader().load(path);
		tex.magFilter = T.NearestFilter;
		tex.minFilter = T.NearestFilter;
		if (like && like.map && like.map.colorSpace) {
			tex.colorSpace = like.map.colorSpace;
		}
		var mat = like && typeof like.clone === 'function' ? like.clone() : new T.MeshLambertMaterial();
		mat.map = tex;
		mat.transparent = false;
		mat.alphaTest = 0.1;
		mat.needsUpdate = true;
		modelMaterials[path] = mat;
		return mat;
	}

	function buildChest(T, mat, floorAbove) {
		var group = new T.Group();
		group.name = CHEST_RENDER_NAME;
		var floor = MODEL_BASE_Y + floorAbove;
		var cx = 0.45; // к корме
		var bottom = new T.Mesh(cubeUv(T, 12, 8, 12, 0, 76), mat);
		bottom.position.set(cx, floor + 4 / 16, 0);
		var lid = new T.Mesh(cubeUv(T, 12, 4, 12, 0, 59), mat);
		lid.position.set(cx, floor + 8 / 16 + 2 / 16, 0);
		// замок — на стороне к сидящему (нос, −x)
		var lock = new T.Mesh(cubeUv(T, 1, 4, 2, 0, 59), mat);
		lock.position.set(cx - 6 / 16 - 0.5 / 16, floor + 7 / 16, 0);
		group.add(bottom, lid, lock);
		return group;
	}

	// RaftModel: «bottom» — addBox(-14,-11,-4, 28,20,4) и addBox(-14,-9,-8, 28,16,4), повёрнуто на 90° по X:
	// 28 — вдоль плота, 20 (16) — поперёк, 4 — толщина. Строим коробки в развёртке модели и кладём их плашмя.
	function buildRaft(T, mat, tw, th) {
		var group = new T.Group();
		group.name = RAFT_RENDER_NAME;
		var deck = new T.Mesh(cubeUv(T, 28, 20, 4, 0, 0, tw, th), mat);
		deck.rotation.x = -Math.PI / 2;
		deck.position.set(0, MODEL_BASE_Y + RAFT_DECK - 2 / 16, 0);
		var under = new T.Mesh(cubeUv(T, 28, 16, 4, 0, 0, tw, th), mat);
		under.rotation.x = -Math.PI / 2;
		under.position.set(0, MODEL_BASE_Y + RAFT_DECK - 6 / 16, 0);
		group.add(deck, under);
		return group;
	}

	// Вёсла плота. Геометрия весла у лодки и плота одна (2×2×18 + 1×6×7), отличается только место на текстуре:
	// у лодки клиента левое — texOffs (62,0), правое — (62,20) (текстура 128×64); у RaftModel — (0,24) и (40,24).
	// Меши вёсел клиента (их анимирует сам клиент) оставляем, копируем им геометрию со сдвинутыми UV и даём текстуру плота.
	function retexPaddles(mesh, mat, tw, th) {
		mesh.traverse(function (o) {
			var side = o.isMesh && /^paddle_(left|right)$/.exec(o.name || '');
			if (!side || o.userData.b24mcRaft || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.uv) {
				return;
			}
			var oldTh = (o.material && o.material.map && o.material.map.image && o.material.map.image.height) || 64;
			var oldTw = (o.material && o.material.map && o.material.map.image && o.material.map.image.width) || 128;
			var dx = side[1] === 'left' ? -62 : -22;
			var dy = side[1] === 'left' ? 24 : 4;
			var g = o.geometry.clone();
			var uv = g.attributes.uv;
			for (var i = 0; i < uv.count; i++) {
				var px = uv.getX(i) * oldTw + dx;
				var py = (1 - uv.getY(i)) * oldTh + dy;
				uv.setXY(i, px / tw, 1 - py / th);
			}
			uv.needsUpdate = true;
			o.geometry = g;
			o.material = mat;
			o.userData.b24mcRaft = true;
		});
	}

	// Корпус лодки клиента у плота прячем навсегда: клиент сам ставит видимость частей модели при обновлениях сущности
	// (например, «заплатку» воды — по renderHints.boatWaterPatchVisible на каждом движении, корпус — при обновлении
	// модели), и одноразовое visible = false он перезаписывал — в движении плот снова становился лодкой. Поэтому у этих
	// объектов свойство visible заменено: всегда false, запись игнорируется.
	function lockHidden(o) {
		if (!o || o.userData && o.userData.b24mcHidden) {
			return;
		}
		Object.defineProperty(o, 'visible', {
			configurable: true,
			enumerable: true,
			get: function () {
				return false;
			},
			set: function () {},
		});
		if (o.userData) {
			o.userData.b24mcHidden = true;
		}
	}

	function hideHull(mesh) {
		for (var i = 0; i < mesh.children.length; i++) {
			if (HULL_PARTS[mesh.children[i].name]) {
				lockHidden(mesh.children[i]);
			}
		}
		if (mesh.userData && mesh.userData.boatWaterPatch) {
			lockHidden(mesh.userData.boatWaterPatch);
		}
	}

	var chestRenderHooked = false;
	function hookChestRender() {
		if (chestRenderHooked) {
			return;
		}
		chestRenderHooked = true;
		var decorate = function () {
			try {
				var T = window.THREE;
				var ents = window.world && window.world.entities && window.world.entities.entities;
				if (!T || !ents || !T.BoxGeometry || !T.TextureLoader) {
					return;
				}
				for (var id in ents) {
					var n = ents[id];
					var name = n && (n.realName || (n.originalEntity && n.originalEntity.name));
					var wood = chestWood(name);
					var raft = isRaftName(name);
					if ((!wood && !raft) || !n.children) {
						continue;
					}
					var mesh = null;
					for (var i = 0; i < n.children.length; i++) {
						if (n.children[i].name === 'mesh') {
							mesh = n.children[i];
						}
					}
					if (!mesh) {
						continue;
					}
					var like = null;
					var needLike = (raft && !mesh.getObjectByName(RAFT_RENDER_NAME)) || (wood && !mesh.getObjectByName(CHEST_RENDER_NAME));
					if (needLike) {
						mesh.traverse(function (o) {
							if (!like && o.isMesh && o.material && o.material.map) {
								like = o.material;
							}
						});
					}
					if (raft) {
						hideHull(mesh);
						var rw = name.replace(/_(chest_)?raft$/, '');
						var rtex = wood ? 'textures/entity/chest_boat/' + rw + '.png' : 'textures/entity/boat/' + rw + '.png';
						var rth = wood ? 128 : 64;
						var rmat = modelMaterial(T, rtex, like);
						if (!mesh.getObjectByName(RAFT_RENDER_NAME)) {
							mesh.add(buildRaft(T, rmat, 128, rth));
						}
						retexPaddles(mesh, rmat, 128, rth);
					}
					if (wood && !mesh.getObjectByName(CHEST_RENDER_NAME)) {
						mesh.add(buildChest(T, modelMaterial(T, 'textures/entity/chest_boat/' + wood + '.png', like),
							raft ? RAFT_DECK : BOAT_FLOOR));
					}
				}
			} catch (e) {
				// не мешаем игре
			}
		};
		// на каждом кадре (animLoop клиента вызывает window.beforeRenderFrame перед отрисовкой) — новая или
		// пересозданная модель меняется до того, как её нарисуют; таймер — запасной путь и регистрация хука
		var frameHooked = false;
		setInterval(function () {
			if (!frameHooked && Array.isArray(window.beforeRenderFrame)) {
				window.beforeRenderFrame.push(decorate);
				frameHooked = true;
			}
			decorate();
		}, 500);
	}

	// ---------------------------------------------------------------------------------------------------------------
	// Полоска прочности инструментов. Сервер снимает прочность как положено и присылает её в set_slot / window_items
	// (компонент damage), бот клиента её разбирает (bot.inventory: durabilityUsed верный). Но хотбар и окна
	// (minecraft-inventory-gui) получают предмет через свой маппер: он создаёт новый Item из prismarine-item и копирует
	// в него только массив components, а геттер durabilityUsed в prismarine-item читает damage лишь из componentMap
	// (его заполняет только Item.fromNotch). Итог — durabilityUsed = 0, durability = maxDurability: полоски нет,
	// в подсказке нет «Durability», и кирка ломается «внезапно».
	// Маппер и prismarine-item — внутри бандла клиента, снаружи до них не достать, поэтому подменяем модуль
	// prismarine-item при загрузке: чанк с ним (static/js/918.*.js) кладётся в self.webpackChunkminecraft_web_client
	// раньше, чем грузится рантайм webpack (index.*.js), а этот скрипт стоит в <head> ещё раньше. Модуль узнаём
	// по исходному тексту (class Item{ и get durabilityUsed), не по номеру. Каждый созданный загрузчиком класс Item
	// получает геттер durabilityUsed, который при пустом componentMap берёт damage из components. Если модуль
	// не нашёлся (другая сборка клиента) — ничего не меняется.
	var ITEM_MARK = '__b24mcDurability';
	var CHUNKS = 'webpackChunkminecraft_web_client';

	function damageFromComponents(item) {
		var map = item.componentMap;
		if (map && typeof map.has === 'function' && map.has('damage')) {
			return undefined;
		}
		var list = item.components;
		if (!Array.isArray(list)) {
			return undefined;
		}
		for (var i = 0; i < list.length; i++) {
			var c = list[i];
			if (c && c.type === 'damage' && typeof c.data === 'number') {
				return c.data;
			}
		}
		return undefined;
	}

	function patchItemClass(Item) {
		var proto = Item && Item.prototype;
		if (!proto || Object.prototype.hasOwnProperty.call(proto, ITEM_MARK)) {
			return;
		}
		var d = Object.getOwnPropertyDescriptor(proto, 'durabilityUsed');
		if (!d || typeof d.get !== 'function' || !d.configurable) {
			return;
		}
		Object.defineProperty(proto, 'durabilityUsed', {
			configurable: true,
			enumerable: d.enumerable,
			get: function () {
				var v = damageFromComponents(this);
				return v === undefined ? d.get.call(this) : v;
			},
			set: d.set,
		});
		Object.defineProperty(proto, ITEM_MARK, { value: true });
	}

	function wrapItemFactory(factory) {
		var wrapped = function (module) {
			var result = factory.apply(this, arguments);
			var loader = module && module.exports;
			if (typeof loader === 'function') {
				var load = function () {
					var Item = loader.apply(this, arguments);
					try {
						patchItemClass(Item);
					} catch (e) {
						// не мешаем игре
					}
					return Item;
				};
				for (var k in loader) {
					load[k] = loader[k];
				}
				module.exports = load;
			}
			return result;
		};
		wrapped[ITEM_MARK] = true;
		return wrapped;
	}

	function isItemModule(factory) {
		var src;
		try {
			src = Function.prototype.toString.call(factory);
		} catch (e) {
			return false;
		}
		return src.indexOf('class Item{') !== -1 && src.indexOf('get durabilityUsed') !== -1;
	}

	function patchChunk(chunk) {
		var modules = chunk && chunk[1];
		if (!modules || typeof modules !== 'object') {
			return;
		}
		for (var id in modules) {
			var f = modules[id];
			if (typeof f === 'function' && !f[ITEM_MARK] && isItemModule(f)) {
				modules[id] = wrapItemFactory(f);
			}
		}
	}

	(function hookChunks() {
		try {
			var list = window[CHUNKS] = window[CHUNKS] || [];
			for (var i = 0; i < list.length; i++) {
				patchChunk(list[i]);
			}
			var push = list.push;
			list.push = function () {
				for (var j = 0; j < arguments.length; j++) {
					try {
						patchChunk(arguments[j]);
					} catch (e) {
						// не мешаем игре
					}
				}
				return push.apply(this, arguments);
			};
		} catch (e) {
			// не мешаем игре
		}
	})();

	// Бот создаётся при каждом подключении (в том числе «Переподключиться») — проверяем каждые 250 мс.
	setInterval(function () {
		try {
			var bot = window.bot;
			if (bot && bot._client && bot.version === '26.1') {
				fix(bot._client);
				boatPhysics(bot);
				entityCollision(bot);
				hookVehicleInventory();
				hookChestRender();
				hookChestButton();
			}
		} catch (e) {
			// не мешаем игре
		}
	}, 250);
})();
