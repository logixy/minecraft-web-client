'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const mc = require('minecraft-protocol')
const features = require('../../site/logixy-entities')

const manifest = {
  kebab: { width: 1, height: 1, texture: 'kebab' },
  fighters: { width: 4, height: 2, texture: 'fighters' }
}
const registry = [
  { key: 'minecraft:kebab', value: { type: 'compound', value: {
    asset_id: { type: 'string', value: 'minecraft:kebab' },
    width: { type: 'int', value: 1 }, height: { type: 'int', value: 1 }
  } } },
  { key: 'minecraft:fighters' }
]

test('paintings resolve exact server registry IDs and known-pack entries', () => {
  assert.deepEqual(features.resolvePainting({ variantId: 0 }, registry, manifest),
    { name: 'kebab', width: 1, height: 1, texture: 'kebab' })
  assert.deepEqual(features.resolvePainting({ variantId: 1 }, registry, manifest),
    { name: 'fighters', width: 4, height: 2, texture: 'fighters' })
  assert.equal(features.resolvePainting({ variantId: 42 }, registry, manifest), null)
  assert.equal(features.resolvePainting(null, registry, manifest).name, 'kebab')
  assert.equal(features.resolvePainting({ variantData: { assetId: 'other:arbitrary', width: 1, height: 1 } }, registry, manifest), null)
})

test('real 26.1 metadata holder encoding round-trips into a painting variant', () => {
  const serializer = mc.createSerializer({ isServer: true, version: '26.1', state: 'play' })
  const parser = mc.createDeserializer({ isServer: false, version: '26.1', state: 'play' })
  const buffer = serializer.createPacketBuffer({ name: 'entity_metadata', params: {
    entityId: 55, metadata: [
      { key: 8, type: 'direction', value: 2 },
      { key: 9, type: 'painting_variant', value: { variantId: 1 } }
    ]
  } })
  const packet = parser.parsePacketBuffer(buffer).data.params
  assert.deepEqual(features.resolvePainting(packet.metadata[1].value, registry, manifest),
    { name: 'fighters', width: 4, height: 2, texture: 'fighters' })
  assert.deepEqual(features.facingNormal(packet.metadata[0].value), { x: 0, y: 0, z: -1 })
})

test('all six painting directions have unit normals', () => {
  for (let direction = 0; direction < 6; direction++) {
    const n = features.facingNormal(direction)
    assert.equal(n.x * n.x + n.y * n.y + n.z * n.z, 1)
  }
  assert.equal(features.facingNormal(9), null)
})

test('painting attachment blocks convert to vanilla centers for even and odd dimensions', () => {
  const anchor = { x: 10, y: 64, z: 20 }
  assert.deepEqual(features.paintingCenter(anchor, { width: 4, height: 2 }, 3),
    { x: 11, y: 65, z: 20.03125 })
  assert.deepEqual(features.paintingCenter(anchor, { width: 1, height: 1 }, 2),
    { x: 10.5, y: 64.5, z: 20.96875 })
  assert.equal(features.paintingDirection({}, { objectData: 4 }), 4)
  assert.equal(features.paintingDirection({ 8: 2 }, { objectData: 4 }), 2)
  assert.equal(features.paintingDirection({}, {}), 3)
})

test('real modern painting spawn preserves the attachment block and 3D direction', () => {
  const data = require('minecraft-data')('26.1')
  const serializer = mc.createSerializer({ isServer: true, version: '26.1', state: 'play' })
  const parser = mc.createDeserializer({ isServer: false, version: '26.1', state: 'play' })
  const buffer = serializer.createPacketBuffer({ name: 'spawn_entity', params: {
    entityId: 55, objectUUID: '11111111-2222-4333-8444-555555555555',
    type: data.entitiesByName.painting.id, x: 10, y: 64, z: 20,
    pitch: 0, yaw: 0, headPitch: 0, objectData: 3, velocity: { x: 0, y: 0, z: 0 }
  } })
  const packet = parser.parsePacketBuffer(buffer).data.params
  assert.equal(features.paintingDirection({}, packet), 3)
  assert.deepEqual(features.paintingCenter(packet, { width: 4, height: 2 }, 3),
    { x: 11, y: 65, z: 20.03125 })
})

test('fishing visuals use real owner IDs and a continuous line with finite endpoints', () => {
  const bobber = { position: { x: 100, y: 63.5, z: -20 } }
  const owner = { yaw: 0, eyeHeight: 1.62, position: { x: 105, y: 64, z: -15 } }
  assert.equal(features.ownerId({}, { data: 17 }), 17)
  assert.equal(features.ownerId({ ownerId: 18 }, { data: 17 }), 18)
  assert.equal(features.ownerId({}, { data: 0 }), null)
  const points = features.linePoints(bobber, owner, true)
  assert.equal(points.length, 25)
  assert.deepEqual(points[0], { x: 0, y: 0.08, z: 0 })
  assert.ok(points.every(p => [p.x, p.y, p.z].every(Number.isFinite)))
})

test('rod cast state changes first-person properties without changing packets or other items', () => {
  const properties = { 'minecraft:display_context': 'firstperson' }
  const cast = features.rodProperties({ name: 'fishing_rod' }, properties, null, true)
  assert.equal(cast['minecraft:fishing_rod/cast'], true)
  assert.equal(properties['minecraft:fishing_rod/cast'], undefined)
  assert.equal(features.rodProperties({ name: 'stick' }, properties, null, true), properties)
  const gui = { 'minecraft:display_context': 'gui' }
  assert.equal(features.rodProperties({ name: 'fishing_rod' }, gui, null, true), gui)
})

test('native occlusion cannot reshow the replaced pink painting or bobber model', () => {
  for (const kind of ['painting', 'bobber']) {
    const mesh = { name: 'mesh', visible: true }
    const debug = { name: 'debug', visible: false }
    const native = { visible: true, children: [mesh, debug] }
    const visual = { kind }
    features.replaceNative(visual, native)
    // Match the real native Entities.render visibility assignment after our frame hook.
    native.visible = true
    assert.equal(mesh.visible, false)
    assert.equal(debug.visible, false)
    assert.equal(native.visible, true)
    features.replaceNative(visual, native)
    features.releaseNative(visual)
    assert.equal(mesh.visible, true)
  }
})

test('replaced model cleanup preserves initial visibility and follows renderer model replacement', () => {
  const hidden = { name: 'mesh', visible: false }
  const next = { name: 'mesh', visible: true }
  const visual = {}
  features.replaceNative(visual, { children: [hidden] })
  features.replaceNative(visual, { children: [next] })
  assert.equal(hidden.visible, false)
  assert.equal(next.visible, false)
  features.replaceNative(visual, null)
  assert.equal(next.visible, true)
  features.releaseNative(visual)
})
