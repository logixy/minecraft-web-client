'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const mc = require('minecraft-protocol')
const sleep = require('../../site/logixy-sleep')

function packet(metadata, entityId = 17) {
  const serializer = mc.createSerializer({ isServer: true, version: '26.1', state: 'play' })
  const parser = mc.createDeserializer({ isServer: false, version: '26.1', state: 'play' })
  return parser.parsePacketBuffer(serializer.createPacketBuffer({
    name: 'entity_metadata', params: { entityId, metadata }
  })).data.params
}
const pose = value => ({ key: 6, type: 'pose', value })
const bed = value => ({ key: 14, type: 'optional_block_pos', value })

function fixture() {
  const bot = new EventEmitter()
  Object.assign(bot, { version: '26.1', _client: new EventEmitter(), entity: { id: 17 }, isSleeping: false })
  const changes = []
  const session = sleep.attach(bot, { changed: value => changes.push(value) })
  // Match pinned entities/bed plugins: entitySleep -> isSleeping + sleep.
  bot.on('entitySleep', entity => {
    if (entity === bot.entity) { bot.isSleeping = true; bot.emit('sleep') }
  })
  bot.on('entityWake', entity => {
    if (entity === bot.entity) { bot.isSleeping = false; bot.emit('wake') }
  })
  bot._client.on('entity_metadata', p => {
    if (p.entityId === bot.entity.id && p.metadata.some(e => e.key === 6 && e.value === 2 || e.key === 14 && e.value)) {
      bot.emit('entitySleep', bot.entity)
    }
  })
  return { bot, session, changes, receive: entries => bot._client.emit('entity_metadata', packet(entries)) }
}

test('pinned 26.1 player metadata keys and real serializer encoding', () => {
  const keys = require('minecraft-data')('26.1').entitiesByName.player.metadataKeys
  assert.equal(keys[6], 'pose')
  assert.equal(keys[14], 'sleeping_pos')
  const p = packet([pose(2), bed({ x: -7, y: 64, z: 12 })])
  assert.deepEqual(p.metadata, [pose(2), bed({ x: -7, y: 64, z: 12 })])
  assert.deepEqual(packet([pose(0), bed(null)]).metadata, [pose(0), bed(undefined)])
})

test('daytime right click and resolved sleep() never open UI or lower camera', async () => {
  const { bot, changes } = fixture()
  let optimistic = 0
  bot.on('goingToSleep', () => optimistic++)
  bot.sleep = async () => {}
  bot.emit('goingToSleep', {})
  await bot.sleep()
  assert.equal(optimistic, 0)
  assert.deepEqual(changes, [])
  assert.equal(sleep.confirmed(bot), false)
  assert.equal(sleep.eyeHeight(bot, 1.62), 1.62)
  assert.equal(sleep.sleepingView(bot), null)
})

test('confirmed sleep precedes native sleep event, ignores unrelated metadata, and wakes', () => {
  const { bot, receive, changes } = fixture()
  bot._client.emit('entity_metadata', packet([pose(2)], 99))
  assert.equal(sleep.confirmed(bot), false)
  receive([pose(2), bed({ x: 2, y: 64, z: 3 })])
  assert.equal(bot.isSleeping, true)
  assert.equal(sleep.eyeHeight(bot, 1.62), 0.2)
  receive([{ key: 9, type: 'float', value: 20 }])
  assert.deepEqual(changes, [true])
  receive([pose(0), bed(null)])
  assert.equal(bot.isSleeping, false)
  assert.deepEqual(changes, [true, false])
  assert.equal(sleep.eyeHeight(bot, 1.27), 1.27)
})

test('partial metadata merges conservatively without stale sleeping_pos defeating wake', () => {
  const tracker = sleep.createTracker()
  tracker.metadata(packet([bed({ x: 0, y: 64, z: 0 })]).metadata)
  assert.equal(tracker.sleeping, true)
  tracker.metadata(packet([pose(0)]).metadata)
  assert.equal(tracker.sleeping, false)
  tracker.metadata(packet([bed({ x: 0, y: 64, z: 0 })]).metadata)
  assert.equal(tracker.sleeping, false)
  tracker.metadata(packet([pose(2)]).metadata)
  assert.equal(tracker.sleeping, true)
  tracker.metadata(packet([bed(null)]).metadata)
  assert.equal(tracker.sleeping, false)
})

test('native wake animation, respawn, death, disconnect clear authoritative state', () => {
  for (const event of ['entityWake', 'respawn', 'death', 'end', 'packet-respawn', 'packet-login']) {
    const { bot, receive, session } = fixture()
    receive([pose(2), bed({ x: 1, y: 64, z: 1 })])
    if (event.startsWith('packet-')) bot._client.emit(event.slice(7), {})
    else bot.emit(event, bot.entity)
    assert.equal(sleep.confirmed(bot), false, event)
    assert.equal(bot.isSleeping, false, event)
    assert.equal(session.tracker.bed, null, event)
  }
})

test('native wake is not duplicated and disposal removes only helper listeners', () => {
  const { bot, receive, session } = fixture()
  let wakes = 0
  bot.on('wake', () => wakes++)
  receive([pose(2)])
  bot.emit('entityWake', bot.entity)
  assert.equal(wakes, 1)
  const count = bot._client.listenerCount('entity_metadata')
  session.dispose()
  assert.equal(bot._client.listenerCount('entity_metadata'), count - 1)
  assert.equal(bot.listenerCount('wake'), 1)
})

test('browser integration opens on confirmation and closes only the bed modal', () => {
  const bot = Object.assign(new EventEmitter(), {
    version: '26.1', _client: new EventEmitter(), entity: { id: 17 }, isSleeping: false
  })
  const stack = [{ reactType: 'chat' }]
  const win = {
    activeModalStack: stack,
    showModal: modal => stack.push(modal),
    setInterval: () => 1,
    clearInterval: () => {}
  }
  const installed = sleep.install(win)
  win.bot = bot
  bot.emit('goingToSleep', {})
  assert.deepEqual(stack, [{ reactType: 'chat' }])
  bot._client.emit('entity_metadata', packet([pose(2)]))
  assert.deepEqual(stack, [{ reactType: 'chat' }, { reactType: 'bed' }])
  bot._client.emit('respawn', {})
  assert.deepEqual(stack, [{ reactType: 'chat' }])
  installed.dispose()
  assert.equal(win.bot, bot)
})

test('clearing the global bot disposes the session and closes its bed modal', () => {
  const bot = Object.assign(new EventEmitter(), {
    version: '26.1', _client: new EventEmitter(), entity: { id: 17 }, isSleeping: false
  })
  const stack = []
  const win = {
    activeModalStack: stack, showModal: modal => stack.push(modal),
    setInterval: () => 1, clearInterval() {}
  }
  const installed = sleep.install(win)
  win.bot = bot
  bot._client.emit('entity_metadata', packet([pose(2)]))
  assert.equal(stack.length, 1)
  win.bot = undefined
  assert.equal(stack.length, 0)
  assert.equal(sleep.confirmed(bot), false)
  assert.equal(bot._client.listenerCount('entity_metadata'), 0)
  installed.dispose()
})

test('swim/crouch/elytra heights and entities are never mutated; no packet writes', () => {
  const { bot, receive } = fixture()
  bot._client.write = () => assert.fail('must not write packets')
  bot.entity.height = 1.8
  bot.entity.eyeHeight = 1.62
  for (const [value, height] of [[3, 0.4], [5, 1.27], [1, 0.4]]) {
    receive([pose(value)])
    assert.equal(sleep.eyeHeight(bot, height), height)
    assert.equal(bot.entity.height, 1.8)
    assert.equal(bot.entity.eyeHeight, 1.62)
  }
})

test('render-only bed direction uses server bed position and never bot.look', () => {
  const { bot, receive } = fixture()
  class Vec3 { constructor(x, y, z) { Object.assign(this, { x, y, z }) } }
  bot.entity.position = new Vec3(0, 64, 0)
  bot.look = () => assert.fail('must not change network look')
  bot.blockAt = position => {
    assert.deepEqual(position, new Vec3(-7, 64, 12))
    return { name: 'red_bed', getProperties: () => ({ facing: 'west' }) }
  }
  receive([pose(2), bed({ x: -7, y: 64, z: 12 })])
  assert.deepEqual(sleep.sleepingView(bot), { eyeHeight: 0.2, yaw: -Math.PI / 2, pitch: 0 })
})
