'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const visuals = require('../../site/logixy-item-visuals')

test('cart follows all four bends continuously and exits aligned to a straight', () => {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const shape = (sz > 0 ? 'south' : 'north') + (sx > 0 ? '_east' : '_west')
    let heading = sz * Math.PI / 2
    for (let i = 0; i <= 10; i++) {
      const { yaw } = visuals.railPose(shape, 0.5 + sx * i / 20, 0.5 + sz * (10 - i) / 20, heading)
      assert.ok(Math.abs(yaw - heading) <= Math.PI / 20 + 1e-8)
      if (i === 5) assert.ok(Math.abs(Math.tan(yaw) - sx * sz) < 1e-8)
      heading = yaw
    }
    assert.ok(Math.abs(visuals.railPose('east_west', 0, 0, heading).yaw - heading) < 1e-8)
  }
})

test('cart slope rises in the same world direction even with reversed yaw', () => {
  for (const direction of ['east', 'west', 'north', 'south']) {
    for (const previous of [0, Math.PI]) {
      const { yaw, tilt } = visuals.railPose('ascending_' + direction, 0.5, 0.5, previous)
      const along = ['east', 'west'].includes(direction) ? Math.cos(yaw) : -Math.sin(yaw)
      const rise = ['east', 'south'].includes(direction) ? 1 : -1
      assert.ok(Math.abs(along * Math.tan(tilt) - rise) < 1e-8)
    }
  }
  assert.equal(visuals.railPose(null, 0, 0, 0), null)
})

function vec (x = 0, y = 0, z = 0) {
  return { x, y, z, clone () { return vec(this.x, this.y, this.z) },
    set (x, y, z, order) { Object.assign(this, { x, y, z }); if (order) this.order = order; return this } }
}
function mesh () {
  return { name: 'mesh', position: vec(0, 0.2, 0), rotation: Object.assign(vec(), { order: 'XYZ' }),
    scale: vec(0.5, 0.5, 0.5), onBeforeRender () {}, updateMatrix () {} }
}
function drop (id = 7) {
  return { realName: 'item', originalEntity: { id, name: 'item' },
    position: vec(10, 64, 20), children: [mesh()] }
}
function pose (object) {
  return ['position', 'rotation', 'scale'].map(key => {
    const v = object[key]
    return [v.x, v.y, v.z]
  })
}
function hand (name = 'minecraft:fishing_rod') {
  return { armTransformGroup: {}, currentDisplayType: 'item',
    lastHeldItem: { name }, holdingBlock: mesh() }
}

test('real dropped items bob/spin without cumulative drift or root trajectory changes', () => {
  const root = drop()
  const manager = { entities: { 7: root } }
  const controller = visuals.createController()
  const nativeCallback = root.children[0].onBeforeRender
  const original = pose(root.children[0])
  controller.update(manager, 1000)
  controller.update(manager, 1500)
  const once = pose(root.children[0])
  for (let i = 0; i < 100; i++) controller.update(manager, 1500)
  assert.deepEqual(pose(root.children[0]), once)
  assert.equal(once[1][1], 0.5)
  assert.equal(once[0][1], 0.2 + Math.sin(1) * 0.1)
  root.position.set(11, 63, 22) // Simulated server interpolation remains authoritative.
  controller.update(manager, 2000)
  assert.deepEqual([root.position.x, root.position.y, root.position.z], [11, 63, 22])
  delete manager.entities[7]
  controller.update(manager, 2500)
  assert.deepEqual(pose(root.children[0]), original)
  assert.equal(root.children[0].onBeforeRender, nativeCallback)
})

test('ID reuse and replaced meshes clean up native callbacks and old transforms', () => {
  const first = drop()
  const second = drop()
  const callback = first.children[0].onBeforeRender
  const controller = visuals.createController()
  const manager = { entities: { 7: first } }
  controller.update(manager, 0)
  controller.update(manager, 1000)
  manager.entities[7] = second
  controller.update(manager, 1200)
  assert.equal(first.children[0].rotation.y, 0)
  assert.equal(first.children[0].onBeforeRender, callback)
  const old = second.children[0]
  second.children[0] = mesh()
  controller.update(manager, 1500)
  assert.equal(old.rotation.y, 0)
  controller.dispose()
  assert.equal(second.children[0].position.y, 0.2)
})

test('non-server items, projectiles, and other entities are unaffected', () => {
  const fake = drop()
  delete fake.originalEntity
  const projectile = drop()
  projectile.realName = projectile.originalEntity.name = 'snowball'
  const controller = visuals.createController()
  const manager = { entities: { fake, projectile } }
  const before = [pose(fake.children[0]), pose(projectile.children[0])]
  controller.update(manager, 0)
  controller.update(manager, 1000)
  assert.deepEqual([pose(fake.children[0]), pose(projectile.children[0])], before)
})

test('rod uses inherited vanilla display pose once; other tools remain untouched', () => {
  const rod = hand()
  const sword = hand('minecraft:diamond_sword')
  const original = pose(rod.holdingBlock)
  const swordPose = pose(sword.holdingBlock)
  const controller = visuals.createController()
  const manager = { entities: {}, worldRenderer: { holdingBlock: rod, holdingBlockLeft: sword } }
  for (let i = 0; i < 100; i++) controller.update(manager, i * 16)
  assert.deepEqual(pose(rod.holdingBlock),
    [[0, 1.6 / 16, 0.8 / 16], [0, Math.PI / 2, 25 * Math.PI / 180], [0.68, 0.68, 0.68]])
  assert.deepEqual(pose(sword.holdingBlock), swordPose)
  rod.lastHeldItem = { name: 'minecraft:stick' }
  controller.update(manager, 2000)
  assert.deepEqual(pose(rod.holdingBlock), original)
})

test('hand mesh replacement, renderer shutdown, and disposal restore owned changes only', () => {
  const rod = hand()
  const controller = visuals.createController()
  const manager = { entities: {}, worldRenderer: { holdingBlock: rod } }
  const original = pose(rod.holdingBlock)
  controller.update(manager, 0)
  const old = rod.holdingBlock
  rod.holdingBlock = mesh()
  controller.update(manager, 50)
  assert.deepEqual(pose(old), original)
  controller.update(null, 100)
  assert.deepEqual(pose(rod.holdingBlock), original)
  controller.update(manager, 150)
  controller.dispose()
  controller.dispose()
  assert.deepEqual(pose(rod.holdingBlock), original)
})

test('legacy hand renderer is not given a guessed modern transform', () => {
  const rod = hand()
  delete rod.armTransformGroup
  const original = pose(rod.holdingBlock)
  visuals.createController().update({ worldRenderer: { holdingBlock: rod } }, 0)
  assert.deepEqual(pose(rod.holdingBlock), original)
})

test('install reconnects one frame callback and disposes its timer and callback', () => {
  let interval
  let cleared = false
  const win = { beforeRenderFrame: [], performance: { now: () => 0 },
    setInterval (fn) { interval = fn; return 42 },
    clearInterval (id) { cleared = id === 42 } }
  const installed = visuals.install(win)
  const old = win.beforeRenderFrame
  assert.equal(old.length, 1)
  win.beforeRenderFrame = []
  interval()
  assert.equal(old.length, 0)
  assert.equal(win.beforeRenderFrame.length, 1)
  installed.dispose()
  assert.equal(win.beforeRenderFrame.length, 0)
  assert.equal(cleared, true)
})

test('frame exceptions are contained and reported only once', () => {
  let reports = 0
  const win = { beforeRenderFrame: [], performance: { now: () => 0 },
    setInterval () {}, clearInterval () {}, logixyReportClientIssue () { reports++ },
    world: { get entities () { throw new Error('test failure') } } }
  const installed = visuals.install(win)
  assert.doesNotThrow(() => { win.beforeRenderFrame[0](); win.beforeRenderFrame[0]() })
  assert.equal(reports, 1)
  installed.dispose()
})

// Public Object3D/SceneOrigin API doubles: root.position is scene-relative,
// getWorldPosition(root) is absolute. Native root transforms are never writable
// through the smoothing path.
function movingDrop () {
  const root = drop()
  const origin = { x: 0, y: 0, z: 0, getWorldPosition: () => ({ ...world }) }
  const world = { x: 10, y: 64, z: 20 }
  root.rotation = vec()
  root.scale = vec(1, 1, 1)
  root.originalEntity.position = vec(10, 64, 20)
  root.originalEntity.onGround = false
  root.userData = { _posTween: { stop () { assert.fail('native tween stopped') } } }
  root.getWorldPosition = v => v.set(root.position.x, root.position.y, root.position.z)
  root.matrixWorld = { determinant: () => root.scale.x * root.scale.y * root.scale.z }
  root.worldToLocal = v => {
    const x = v.x - root.position.x
    const y = v.y - root.position.y
    const z = v.z - root.position.z
    const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y)
    return v.set((c * x - s * z) / root.scale.x, y / root.scale.y,
      (s * x + c * z) / root.scale.z)
  }
  const manager = { entities: { 7: root }, worldRenderer: { version: '26.1', sceneOrigin: origin } }
  const controller = visuals.createController()
  function move (x, y = 64, z = 20) {
    Object.assign(world, { x, y, z })
    root.position.set(x - origin.x, y - origin.y, z - origin.z)
  }
  function output () {
    const p = root.children[0].position
    const x = (p.x - 0) * root.scale.x
    const y = (p.y - 0.2) * root.scale.y
    const z = p.z * root.scale.z
    const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y)
    return [world.x + c * x + s * z, world.y + y, world.z - s * x + c * z]
  }
  return { root, manager, controller, origin, world, move, output }
}

test('20Hz falling item roots produce smooth 60Hz visuals with bounded lag and no authority writes', () => {
  const f = movingDrop()
  const authority = JSON.stringify(f.root.originalEntity)
  const tween = f.root.userData._posTween
  const samples = []
  for (let frame = 0; frame <= 120; frame++) {
    const tick = Math.floor(frame / 3)
    f.move(10 + tick * 0.08, 64 - tick * tick * 0.002)
    const native = { ...f.root.position }
    f.controller.update(f.manager, frame * 1000 / 60)
    assert.deepEqual(f.root.position, native)
    assert.equal(f.root.userData._posTween, tween)
    const out = f.output()
    assert.ok(Math.hypot(out[0] - f.world.x, out[1] - f.world.y) <= 0.500000001)
    samples.push(out)
  }
  assert.equal(JSON.stringify(f.root.originalEntity), authority)
  for (let i = 7; i < samples.length; i++) {
    assert.ok(samples[i][0] > samples[i - 1][0], 'intermediate render frames continue moving')
    assert.ok(samples[i][1] < samples[i - 1][1], 'gravity remains a fall, not an idle bob')
  }
})

test('teleports, pauses, world replacement and ID reuse reset without phantom collection frames', () => {
  const f = movingDrop()
  f.controller.update(f.manager, 0)
  f.move(10.2, 63.8)
  f.controller.update(f.manager, 50)
  assert.ok(f.output()[0] < f.world.x)
  f.move(100, 30)
  f.controller.update(f.manager, 60)
  assert.deepEqual(f.output(), [100, 30, 20])
  f.move(100.2, 29.8)
  f.controller.update(f.manager, 500)
  assert.deepEqual(f.output(), [100.2, 29.8, 20])
  f.move(100.4, 29.6)
  f.controller.update(f.manager, 550)
  f.manager.worldRenderer.sceneOrigin = { getWorldPosition: () => f.world }
  f.controller.update(f.manager, 560)
  assert.deepEqual(f.output(), [100.4, 29.6, 20])
  delete f.manager.entities[7]
  f.controller.update(f.manager, 570)
  assert.deepEqual(pose(f.root.children[0]), pose(mesh()))
  const reused = movingDrop()
  f.manager.entities[7] = reused.root
  f.manager.worldRenderer = reused.manager.worldRenderer
  f.controller.update(f.manager, 580)
  assert.deepEqual(reused.output(), [10, 64, 20])
  assert.equal(Object.keys(f.manager.entities).length, 1)
})

test('damping is frame-rate independent at common 20Hz input boundaries', () => {
  function run (fps) {
    const f = movingDrop(), samples = []
    for (let frame = 0; frame <= fps; frame++) {
      const tick = Math.floor((frame * 20 + 1e-8) / fps)
      f.move(10 + tick * 0.1, 64 - tick * 0.08)
      f.controller.update(f.manager, frame * 1000 / fps)
      if (frame % (fps / 20) === 0) samples.push(f.output())
    }
    return samples
  }
  const reference = run(60)
  for (const fps of [40, 120]) {
    const actual = run(fps)
    actual.forEach((v, i) => v.forEach((n, axis) => assert.ok(Math.abs(n - reference[i][axis]) < 1e-10)))
  }
})

test('world-space offset survives origin shifts and inverse parent rotation/scale without drift', () => {
  const f = movingDrop()
  f.root.rotation.y = Math.PI / 3
  f.root.scale.set(2, 0.5, 3)
  f.controller.update(f.manager, 0)
  f.move(10.2, 63.8, 20.1)
  f.controller.update(f.manager, 50)
  const before = f.output()
  f.origin.x = 4096; f.origin.y = 256; f.origin.z = -8192
  f.move(10.2, 63.8, 20.1)
  for (let i = 0; i < 100; i++) f.controller.update(f.manager, 50)
  f.output().forEach((n, i) => assert.ok(Math.abs(n - before[i]) < 1e-10))
  f.controller.update(f.manager, 100)
  assert.ok(f.output()[0] > before[0])
  f.controller.dispose()
  assert.deepEqual(pose(f.root.children[0]), pose(mesh()))
})

test('motion filtering requires the pinned renderer and a tracked scene-origin position', () => {
  for (const version of ['1.21.1', undefined]) {
    const f = movingDrop()
    f.manager.worldRenderer.version = version
    f.controller.update(f.manager, 0)
    f.move(11)
    f.controller.update(f.manager, 50)
    assert.equal(f.root.children[0].position.x, 0)
  }
  const f = movingDrop()
  f.controller.update(f.manager, 0)
  f.move(10.2)
  f.controller.update(f.manager, 50)
  f.origin.getWorldPosition = () => undefined
  f.controller.update(f.manager, 60)
  assert.equal(f.root.children[0].position.x, 0)
})

test('fast but non-teleport motion hits the lag cap and then converges without overshoot', () => {
  const f = movingDrop()
  f.controller.update(f.manager, 0)
  f.move(12, 62)
  f.controller.update(f.manager, 50)
  assert.ok(Math.abs(Math.hypot(f.output()[0] - 12, f.output()[1] - 62) - 0.5) < 1e-10)
  let distance = 0.5
  for (let frame = 1; frame <= 60; frame++) {
    f.controller.update(f.manager, 50 + frame * 1000 / 60)
    const out = f.output()
    const next = Math.hypot(out[0] - 12, out[1] - 62)
    assert.ok(next <= distance + 1e-12)
    assert.ok(out[0] <= 12 && out[1] >= 62)
    distance = next
  }
  assert.ok(distance < 1e-10)
})

test('zero-scale hidden native roots remain hidden and are not given invalid offsets', () => {
  const f = movingDrop()
  f.controller.update(f.manager, 0)
  f.root.scale.set(0, 0, 0)
  f.move(10.2, 63.8)
  f.controller.update(f.manager, 50)
  assert.deepEqual([f.root.scale.x, f.root.scale.y, f.root.scale.z], [0, 0, 0])
  assert.ok(pose(f.root.children[0]).flat().every(Number.isFinite))
})
