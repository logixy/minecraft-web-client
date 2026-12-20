'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { spawnSync } = require('node:child_process')
const { EventEmitter } = require('node:events')
const { createHash } = require('node:crypto')
const sleep = require('../../site/logixy-sleep')

const helper = path.resolve(__dirname, '../../deploy/patch-client-gameplay.py')
const tempRoot = process.env.LOGIXY_TEST_TMP || path.resolve(__dirname, '../.test-tmp')
fs.mkdirSync(tempRoot, { recursive: true, mode: 0o700 })
function python(code, input = '') {
  return spawnSync('python3', ['-c',
    'import runpy,json,sys\nsys.dont_write_bytecode=True\np=runpy.run_path(sys.argv[1])\n' + code,
    helper], { input, encoding: 'utf8' })
}
const fixtures = python('print(json.dumps({"patches":p["PATCHES"],"sha":p["ORIGINAL_SHA256"]}))')
assert.equal(fixtures.status, 0, fixtures.stderr)
const { patches, sha } = JSON.parse(fixtures.stdout)
const hash = data => createHash('sha256').update(data).digest('hex')
const rendererFile = process.env.LOGIXY_CLIENT_RENDERER_ORIGINAL ||
  (process.env.LOGIXY_CLIENT_UI_ORIGINAL &&
    path.join(path.dirname(process.env.LOGIXY_CLIENT_UI_ORIGINAL), '918.9c98ff18.js'))

function fixture() {
  class Vec3 {
    constructor(x, y, z) { Object.assign(this, { x, y, z }) }
    offset(x, y, z) { return new Vec3(this.x + x, this.y + y, this.z + z) }
  }
  const bot = Object.assign(new EventEmitter(), {
    version: '26.1', _client: new EventEmitter(),
    controlState: { sneak: false },
    entity: { id: 17, position: new Vec3(4, 64, 5), yaw: 1.1, pitch: 0.7,
      height: 1.8, eyeHeight: 1.62, metadata: { 6: 0 } },
    blockAt: () => ({ name: 'red_bed', getProperties: () => ({ facing: 'west' }) })
  })
  const writes = [], looks = [], cameras = [], positions = []
  bot._client.write = (...args) => writes.push(args)
  // Record the ORIGINAL native input operation, without mocking in sleep angles.
  bot.look = (...args) => looks.push(args)
  sleep.attach(bot)
  const ctx = {
    bot, O: bot, LogixySleep: sleep,
    t: { reactive: {}, updateMovementState() {} },
    u: { rl: { isFlying: false } },
    appViewer: {
      backend: { updateCamera: (...args) => cameras.push(args) },
      worldView: { updatePosition: position => positions.push(position) }
    },
    ex: { c: () => 'local-player' }, p: { c: () => 'local-player' },
    resolveBoatPassengerLookYaw: yaw => yaw
  }
  const receive = (value, position) => {
    bot._client.emit('entity_metadata', { entityId: 17, metadata: [
      { key: 6, type: 'pose', value },
      ...(position ? [{ key: 14, type: 'optional_block_pos', value: position }] : [])
    ] })
  }
  return { ctx, bot, receive, writes, looks, cameras, positions }
}
function execute(pair, which, ctx, ...args) {
  let source = pair[which]
  source = source.replace(/^var (?:updateSneakingOrFlying|moveCameraRawHandler)=/, '').replace(/^y=/, '')
  return vm.runInNewContext('(' + source + ')', ctx)(...args)
}

test('gameplay helper reuses exactly the UI helper SHA and both hotbar transforms', () => {
  assert.equal(sha, '267234d10769fe53bc2f40860f0dd725690d681a33f530a39a5d0144094a33c3')
  const result = python('assert p["PATCHES"][:2]==p["UI"]["PATCHES"];print(len(p["PATCHES"]))')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), '6')
})

test('native awake standing, sneak, flying and swim paths are unchanged', () => {
  for (const [sneak, flying, pose, eye] of [
    [false, false, 0, 1.62], [true, false, 5, 1.27],
    [true, true, 0, 1.62], [false, false, 3, 0.4]
  ]) {
    const f = fixture()
    f.bot.controlState.sneak = sneak
    f.ctx.u.rl.isFlying = flying
    f.bot.entity.eyeHeight = eye
    f.bot.entity.metadata[6] = pose
    f.receive(pose)
    const before = JSON.stringify(f.bot.entity)
    execute(patches[2], 0, f.ctx)
    const original = JSON.stringify(f.ctx.t.reactive)
    execute(patches[2], 1, f.ctx)
    assert.equal(JSON.stringify(f.ctx.t.reactive), original)
    assert.equal(sleep.eyeHeight(f.bot, eye), eye)
    for (const index of [3, 4]) {
      f.cameras.length = 0
      execute(patches[index], 0, f.ctx, true)
      const native = f.cameras[0]
      execute(patches[index], 1, f.ctx, true)
      assert.deepEqual(f.cameras[1], native)
    }
    assert.equal(JSON.stringify(f.bot.entity), before)
    assert.deepEqual(f.writes, [])
  }
})

test('only confirmed server sleep lowers native reactive height to 0.2', () => {
  const f = fixture()
  f.bot.emit('goingToSleep', {})
  execute(patches[2], 1, f.ctx)
  assert.equal(f.ctx.t.reactive.eyeHeight, 1.62)
  f.receive(2, { x: 4, y: 64, z: 5 })
  execute(patches[2], 1, f.ctx)
  assert.equal(f.ctx.t.reactive.eyeHeight, 0.2)
  assert.equal(f.bot.entity.eyeHeight, 1.62)
  assert.equal(f.bot.entity.height, 1.8)
  f.receive(0)
  execute(patches[2], 1, f.ctx)
  assert.equal(f.ctx.t.reactive.eyeHeight, 1.62)
})

test('movement and eye-height camera paths use lying angles without changing entity or packets', () => {
  const f = fixture()
  f.receive(2, { x: 4, y: 64, z: 5 })
  const before = JSON.stringify(f.bot.entity)
  for (const index of [3, 4]) {
    execute(patches[index], 1, f.ctx, true)
    const camera = f.cameras.at(-1)
    assert.equal(camera[0], f.bot.entity.position)
    assert.equal(camera[1], -Math.PI / 2)
    assert.equal(camera[2], 0)
    assert.equal(camera[3].movementMode, 'local-player')
    if (index === 3) assert.equal(camera[3].instant, true)
  }
  assert.equal(f.positions[0], f.bot.entity.position)
  assert.equal(JSON.stringify(f.bot.entity), before)
  assert.deepEqual(f.looks, [])
  assert.deepEqual(f.writes, [])
})

test('mouse path retains exact native look arguments; only backend receives sleeping angles', () => {
  const f = fixture()
  const delta = { x: 0.2, y: 0.1 }
  execute(patches[5], 0, f.ctx, delta)
  const nativeLook = f.looks[0]
  const nativeCamera = f.cameras[0]
  execute(patches[5], 1, f.ctx, delta)
  assert.deepEqual(f.cameras[1], nativeCamera)
  f.receive(2, { x: 4, y: 64, z: 5 })
  const before = JSON.stringify(f.bot.entity)
  execute(patches[5], 1, f.ctx, delta)
  assert.deepEqual(f.looks[2], nativeLook)
  assert.equal(f.cameras[2][0], null)
  assert.equal(f.cameras[2][1], -Math.PI / 2)
  assert.equal(f.cameras[2][2], 0)
  assert.equal(JSON.stringify(f.bot.entity), before)
  assert.deepEqual(f.writes, [])
})

test('all native camera paths still work if the optional sleep helper is absent', () => {
  for (const index of [2, 3, 4, 5]) {
    const f = fixture()
    delete f.ctx.LogixySleep
    execute(patches[index], 1, f.ctx, index === 5 ? { x: 0, y: 0 } : true)
    if (index === 2) assert.equal(f.ctx.t.reactive.eyeHeight, 1.62)
    else assert.equal(f.cameras[0][1], f.bot.entity.yaw)
  }
})

test('complete transformation is exact and idempotent; partial and duplicate layouts reject', () => {
  const source = 'before;' + patches.map(pair => pair[0]).join(';between;') + ';after'
  const result = python('s=sys.stdin.read();t=p["transform"](s);assert p["transform"](t)==t;print(t,end="")', source)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'before;' + patches.map(pair => pair[1]).join(';between;') + ';after')
  for (const invalid of [
    source.replace(patches[2][0], ''),
    source + patches[3][0],
    source.replace(patches[0][0], patches[0][1]),
    source.replace('O.entity.yaw,O.entity.pitch', 'O.entity.yaw,0')
  ]) {
    const rejected = python('p["transform"](sys.stdin.read())', invalid)
    assert.notEqual(rejected.status, 0)
    assert.match(rejected.stderr, /Unexpected gameplay patch patterns/)
  }
})

test('CLI rejects a changed original without writing or overwriting anything', () => {
  const dir = fs.mkdtempSync(path.join(tempRoot, 'gameplay-reject-'))
  try {
    const scripts = path.join(dir, 'static/js')
    fs.mkdirSync(scripts, { recursive: true })
    const original = path.join(scripts, 'index.434095cb.js')
    const raw = patches.map(pair => pair[0]).join(';')
    fs.writeFileSync(original, raw)
    const result = spawnSync('python3', [helper, dir], { encoding: 'utf8' })
    assert.notEqual(result.status, 0)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /Unexpected original client SHA-256/)
    assert.equal(fs.readFileSync(original, 'utf8'), raw)
    assert.deepEqual(fs.readdirSync(scripts), ['index.434095cb.js'])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('actual pinned camera paths generate deterministic collision-safe output', {
  skip: !process.env.LOGIXY_CLIENT_UI_ORIGINAL
}, () => {
  const raw = fs.readFileSync(process.env.LOGIXY_CLIENT_UI_ORIGINAL)
  assert.equal(hash(raw), sha)
  const source = raw.toString()
  const dir = fs.mkdtempSync(path.join(tempRoot, 'gameplay-pinned-'))
  try {
    const scripts = path.join(dir, 'static/js')
    fs.mkdirSync(scripts, { recursive: true })
    const original = path.join(scripts, 'index.434095cb.js')
    fs.writeFileSync(original, raw)
    const run = () => spawnSync('python3', [helper, dir], { encoding: 'utf8' })
    const first = run(), second = run()
    assert.equal(first.status, 0, first.stderr)
    assert.equal(second.status, 0, second.stderr)
    assert.equal(first.stdout, second.stdout)
    assert.match(first.stdout, /^\.\/static\/js\/index\.logixy-ui-[a-f0-9]{12}\.js\n$/)
    const target = path.join(dir, first.stdout.trim())
    const output = fs.readFileSync(target, 'utf8')
    assert.ok(first.stdout.includes(hash(output).slice(0, 12)))
    assert.deepEqual(fs.readFileSync(original), raw)
    assert.doesNotThrow(() => new vm.Script(output))
    let restored = output
    for (const [old, patched] of patches) {
      assert.equal(source.split(old).length - 1, 1)
      assert.equal(output.split(patched).length - 1, 1)
      restored = restored.replace(patched, old)
    }
    assert.equal(restored, source)
    // The originals extracted from the real bundle execute identically to the
    // validated fixtures; no renderer API is inferred or monkey-patched.
    for (const index of [2, 3, 4, 5]) {
      const f = fixture()
      const actual = source.slice(source.indexOf(patches[index][0]),
        source.indexOf(patches[index][0]) + patches[index][0].length)
      execute([actual], 0, f.ctx, index === 5 ? { x: 0.2, y: 0.1 } : true)
    }
    fs.writeFileSync(target, 'collision')
    const collision = run()
    assert.notEqual(collision.status, 0)
    assert.equal(collision.stdout, '')
    assert.match(collision.stderr, /Generated client path contains unexpected contents/)
    assert.equal(fs.readFileSync(target, 'utf8'), 'collision')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('actual native modal dedup and reactive body guard track confirmed sleep/wake', {
  skip: !process.env.LOGIXY_CLIENT_UI_ORIGINAL
}, () => {
  const raw = fs.readFileSync(process.env.LOGIXY_CLIENT_UI_ORIGINAL, 'utf8')
  assert.equal(hash(raw), sha)
  const showStart = raw.indexOf('var showModalInner=function(e)')
  const showEnd = raw.indexOf(';window.showModal=showModal;', showStart)
  assert.ok(showStart > 0 && showEnd > showStart)
  const bodyStart = raw.indexOf('syncModalStackBody=function()')
  const bodyEnd = raw.indexOf(';(0,a.Ld)(i,syncModalStackBody)', bodyStart)
  assert.ok(bodyStart > 0 && bodyEnd > bodyStart)
  assert.match(raw, /i=\(0,a\.sj\)\(\[\]\)/)
  assert.match(raw, /\(0,a\.Ld\)\(i,syncModalStackBody\),syncModalStackBody\(\)/)
  assert.equal(raw.split('reactType:"bed"').length - 1, 1)
  assert.match(raw, /e\.on\("goingToSleep",function\(\)\{\(0,o\.K4\)\(\{reactType:"bed"\}\)\}\)/)
  const styles = new Map(), classes = new Set()
  const ctx = {
    i: [],
    document: { body: {
      style: { setProperty: (key, value) => styles.set(key, value) },
      classList: { toggle: (key, value) => value ? classes.add(key) : classes.delete(key) }
    } }
  }
  vm.runInNewContext(raw.slice(showStart, showEnd) + ';var ' + raw.slice(bodyStart, bodyEnd), ctx)
  // Instrument stack mutation as the actual source's sj/Ld subscription does.
  // Execute the unmodified native body callback, not hand-written CSS cleanup.
  const original = ctx.i.splice
  ctx.i.splice = function (...args) {
    const result = original.apply(this, args)
    ctx.syncModalStackBody()
    return result
  }
  const push = ctx.i.push
  ctx.i.push = function (...args) {
    const result = push.apply(this, args)
    ctx.syncModalStackBody()
    return result
  }
  let restored = 0
  const win = {
    activeModalStack: ctx.i, showModal: ctx.showModal,
    setInterval: () => 1, clearInterval() {}
  }
  const installed = sleep.install(win)
  // install must own this bot's presentation callback rather than fixture attach.
  const bot = Object.assign(new EventEmitter(), {
    version: '26.1', _client: new EventEmitter(), entity: { id: 17 }, isSleeping: false
  })
  win.bot = bot
  ctx.showModal({ reactType: 'chat', elem: { show: () => restored++ } })
  restored = 0
  bot.emit('goingToSleep', {})
  assert.equal(ctx.i.length, 1)
  bot._client.emit('entity_metadata', { entityId: 17, metadata: [{ key: 6, type: 'pose', value: 2 }] })
  // Native showModal deduplicates repeated bed opens, even if another listener
  // were to request the same already-active native modal.
  ctx.showModal({ reactType: 'bed' })
  assert.equal(ctx.i.filter(item => item.reactType === 'bed').length, 1)
  assert.equal(classes.has('has-open-modals'), true)
  bot._client.emit('respawn', {})
  assert.equal(ctx.i.length, 1)
  assert.equal(ctx.i[0].reactType, 'chat')
  assert.equal(restored, 1)
  assert.equal(classes.has('has-open-modals'), true)
  ctx.i.splice(0, 1)
  assert.equal(classes.has('has-open-modals'), false)
  assert.equal(styles.get('--has-modals-z'), null)
  bot._client.emit('entity_metadata', { entityId: 17, metadata: [{ key: 6, type: 'pose', value: 2 }] })
  bot.emit('entityWake', bot.entity)
  assert.equal(ctx.i.length, 0)
  assert.equal(classes.has('has-open-modals'), false)
  assert.equal(styles.get('--has-modals-z'), null)
  installed.dispose()
})

test('actual native backend and setFirstPersonCamera apply the 0.2 eye offset and render-only rotation', {
  skip: !rendererFile || !fs.existsSync(rendererFile)
}, () => {
  const raw = fs.readFileSync(rendererFile, 'utf8')
  assert.equal(hash(raw), 'c3defe6da01d642de265b767aac115202bf06f238328599e30dd8f61944b95de')
  const bridge = 'updateCamera:function(m,x,C,S){null==em||em.markCameraUpdate(!m),null==ef||ef.setFirstPersonCamera(m,x,C,S)}'
  const firstPerson = 'x.setFirstPersonCamera=function(m,x,C,S){var B,O=this.playerStateReactive.eyeHeight;this.updateCamera(null!=(B=null==m?void 0:m.offset(0,O,0))?B:null,x,C,S),this.updateCameraSectionPos()}'
  assert.equal(raw.split(bridge).length - 1, 1)
  assert.equal(raw.split(firstPerson).length - 1, 1)
  const f = fixture()
  const camera = [], marks = []
  const renderer = {
    playerStateReactive: f.ctx.t.reactive,
    updateCamera: (...args) => camera.push(args),
    updateCameraSectionPos() {}
  }
  const ctx = { x: renderer, ef: renderer, em: { markCameraUpdate: value => marks.push(value) } }
  vm.runInNewContext(firstPerson, ctx)
  f.ctx.appViewer.backend = vm.runInNewContext('({' + bridge + '})', ctx)
  execute(patches[2], 1, f.ctx)
  execute(patches[3], 1, f.ctx)
  assert.equal(camera.at(-1)[0].y, 65.62)
  f.bot.controlState.sneak = true
  execute(patches[2], 1, f.ctx)
  execute(patches[4], 1, f.ctx)
  assert.equal(camera.at(-1)[0].y, 65.27)
  f.receive(2, { x: 4, y: 64, z: 5 })
  const before = JSON.stringify(f.bot.entity)
  execute(patches[2], 1, f.ctx)
  for (const index of [3, 4]) {
    execute(patches[index], 1, f.ctx)
    const [position, yaw, pitch] = camera.at(-1)
    assert.equal(position.y, 64.2)
    assert.equal(yaw, -Math.PI / 2)
    assert.equal(pitch, 0)
  }
  execute(patches[5], 1, f.ctx, { x: 0.2, y: 0.1 })
  assert.equal(camera.at(-1)[0], null)
  assert.equal(camera.at(-1)[1], -Math.PI / 2)
  assert.equal(camera.at(-1)[2], 0)
  assert.equal(marks.at(-1), true)
  assert.equal(JSON.stringify(f.bot.entity), before)
  assert.deepEqual(f.writes, [])
})
