'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createVoice, channel, encode } = require('../voice')

test('voice is opt-in, follows tracked players, and drops peers on world changes', async t => {
  const attach = createVoice({ key: 'test', secret: 'a'.repeat(32) })
  const tick = () => new Promise(resolve => setTimeout(resolve, 320))
  function player (uuid) {
    const client = new EventEmitter()
    const server = new EventEmitter()
    const messages = {}
    client.state = 'play'
    client.write = (_, { data }) => {
      const end = 2 + data.readUInt16BE()
      messages[data.toString('utf8', 2, end)] = JSON.parse(data.toString('utf8', end + 2))
    }
    t.after(attach(client, server, { uuid, name: uuid }))
    server.emit('login', { worldState: { name: 'minecraft:overworld' } })
    server.emit('position', { x: 0, y: 0, z: 0 })
    const enable = () => client.emit('custom_payload', { channel, data: encode('enable', {}) })
    return { client, server, messages, enable }
  }
  const a = player('Alice')
  const b = player('Bob')
  a.enable()
  a.server.emit('spawn_entity', { entityId: 7, type: 155, objectUUID: 'Bob', x: 48, y: 0, z: 0 })
  await tick()
  assert.deepEqual(a.messages.nearby.players, [])
  assert.equal(b.messages.config, undefined)
  b.enable()
  await tick()
  assert.equal(a.messages.nearby.players[0].identity, 'Bob')
  a.server.emit('rel_entity_move', { entityId: 7, dX: 4096, dY: 0, dZ: 0 })
  await tick()
  assert.deepEqual(a.messages.nearby.players, [])
  b.server.emit('respawn', { worldState: { name: 'minecraft:the_nether' } })
  assert.ok(b.messages.switch)
  b.enable()
  assert.notEqual(a.messages.config.room, b.messages.config.room)
  a.server.emit('sync_entity_position', { entityId: 7, x: 1, y: 0, z: 0 })
  await tick()
  assert.deepEqual(a.messages.nearby.players, [])
})
