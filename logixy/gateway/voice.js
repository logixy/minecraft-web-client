'use strict'

const crypto = require('node:crypto')
const playerType = require('minecraft-data')('26.1').entitiesByName.player.id
const channel = 'minecraft-web-client:voice-chat'
const hearingRange = 48

function encode (action, value) {
  const json = Buffer.from(JSON.stringify(value))
  const data = Buffer.alloc(4 + action.length + json.length)
  data.writeInt16BE(action.length)
  data.write(action, 2)
  data.writeInt16BE(json.length, 2 + action.length)
  json.copy(data, 4 + action.length)
  return data
}

function ticket ({ key, secret }, { uuid, name }, room) {
  const now = Math.floor(Date.now() / 1000)
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const claims = {
    iss: key, sub: uuid, name, nbf: now - 5, exp: now + 60,
    video: {
      room, roomJoin: true, canPublish: true, canPublishSources: ['microphone'],
      canSubscribe: true, canPublishData: false
    }
  }
  const data = part({ alg: 'HS256', typ: 'JWT' }) + '.' + part(claims)
  return data + '.' + crypto.createHmac('sha256', secret).update(data).digest('base64url')
}

function createVoice (credentials) {
  if (!credentials.key || !credentials.secret || credentials.secret.length < 32) throw Error('Invalid LiveKit configuration')
  const sessions = new Map()
  return function attach (front, upstream, { uuid, name }) {
    let room, position, previous, timer, lastJoin = 0
    const entities = new Map()
    const session = { name, room: null }
    const send = (action, value) => {
      if (!front.ended && front.state === 'play') front.write('custom_payload', { channel, data: encode(action, value) })
    }
    function nearby () {
      const players = []
      for (const entity of entities.values()) {
        const peer = sessions.get(entity.uuid)
        if (!position || peer?.room !== room || peer === session) continue
        if (Math.hypot(entity.x - position.x, entity.y - position.y, entity.z - position.z) <= hearingRange) {
          players.push({ identity: entity.uuid, username: peer.name })
          if (players.length === 128) break
        }
      }
      const state = JSON.stringify(players)
      if (state !== previous) send('nearby', { players })
      previous = state
    }
    function leave () {
      clearInterval(timer)
      if (sessions.get(uuid) === session) sessions.delete(uuid)
      previous = undefined
    }
    function join () {
      if (!room || sessions.has(uuid)) return
      session.room = room
      sessions.set(uuid, session)
      send('config', {
        url: 'wss://logixy.net/webplay/voice', room, identity: uuid, hearingRange, moderated: false,
        token: ticket(credentials, { uuid, name }, room)
      })
      timer = setInterval(nearby, 250).unref()
    }
    function world (packet) {
      const id = packet.worldState?.name
      if (!id) return
      const next = 'classic-' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 20)
      entities.clear()
      position = null
      if (next !== room && sessions.get(uuid) === session) {
        leave()
        lastJoin = 0
        send('switch', {})
      }
      room = next
    }
    upstream.on('login', packet => {
      world(packet)
      // Wait until the game login has been forwarded and the channel registered.
      if (room) setImmediate(() => send('available', {}))
    })
    upstream.on('respawn', world)
    upstream.on('spawn_entity', p => {
      if (p.type === playerType) entities.set(p.entityId, { uuid: p.objectUUID, x: p.x, y: p.y, z: p.z })
    })
    upstream.on('entity_destroy', p => { for (const id of p.entityIds) entities.delete(id) })
    for (const event of ['rel_entity_move', 'entity_move_look', 'sync_entity_position', 'entity_teleport']) {
      upstream.on(event, p => {
        const entity = entities.get(p.entityId)
        if (!entity) return
        for (const axis of ['x', 'y', 'z']) entity[axis] = p[axis] ?? entity[axis] + p['d' + axis.toUpperCase()] / 4096
      })
    }
    upstream.on('position', p => {
      const old = position
      position = {}
      for (const axis of ['x', 'y', 'z']) position[axis] = p[axis] + (p.flags?.[axis] ? old?.[axis] || 0 : 0)
    })
    for (const event of ['position', 'position_look']) front.on(event, p => { position = p })
    front.on('custom_payload', p => {
      if (!room || front.state !== 'play' || p.channel !== channel || !Buffer.isBuffer(p.data)) return
      if (p.data.equals(encode('disable', {}))) leave()
      if (p.data.equals(encode('enable', {})) && Date.now() - lastJoin > 1000) {
        lastJoin = Date.now()
        join()
      }
    })
    return leave
  }
}

module.exports = { createVoice, channel, encode, ticket }
