'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const http = require('node:http')
const net = require('node:net')
const crypto = require('node:crypto')
const { WebSocket, createWebSocketStream } = require('ws')
const mc = require('minecraft-protocol')
const yggdrasil = require('yggdrasil')
const { createGateway, loopbackFor, scrub, VERSION, PROTOCOL, TAKEOVER_REASON } = require('../gateway')

const uuid = '11111111-2222-4333-8444-555555555555'
const name = 'WebPlayTest'
const grant = crypto.randomBytes(32).toString('hex')
const key = crypto.randomBytes(32).toString('hex')
const ip = '192.0.2.10'

test('diagnostics redact credentials and URL query strings', () => {
  const token = 'a'.repeat(64)
  const value = scrub('Bearer ' + token + ' https://example.invalid/x?token=private#extra wss://example.invalid/y?t=private')
  assert.ok(!value.includes(token))
  assert.ok(!value.includes('private'))
  assert.ok(!value.includes('#extra'))
})
test('per-client loopback addresses are stable, salted and do not share 127.0.0.1', () => {
  assert.equal(loopbackFor(ip, key), loopbackFor(ip, key))
  assert.notEqual(loopbackFor(ip, key), loopbackFor('192.0.2.11', key))
  assert.notEqual(loopbackFor(ip, key), loopbackFor(ip, 'different-salt'))
  assert.match(loopbackFor('2001:db8::1', key), /^127\.(?!0\.)/)
})
async function setup(t, config = {}) {
  const gateway = createGateway({ gatewayKey: key, clientDir: __dirname, ...config })
  gateway.server.listen(0, '127.0.0.1')
  await once(gateway.server, 'listening')
  t.after(() => {
    gateway.server.closeAllConnections()
    gateway.server.close()
  })
  const address = '127.0.0.1:' + gateway.server.address().port
  const prepare = async (value = {}, authorization = 'Bearer ' + key) => {
    const response = await fetch('http://' + address + '/internal/prepare', {
      method: 'POST', headers: { authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: grant, uuid, name, ip, ...value })
    })
    return { status: response.status, body: await response.json() }
  }
  const socket = (token, origin = 'https://logixy.net', realIp = ip) => new WebSocket(
    'ws://' + address + '/webplay/api/vm/net/socket?token=' + token,
    { headers: { Origin: origin, 'X-Real-IP': realIp } }
  )
  return { ...gateway, prepare, socket, address }
}

test('prepare requires the service key and canonical identity format', async t => {
  const gateway = await setup(t)
  assert.equal((await gateway.prepare({}, 'Bearer bad')).status, 403)
  assert.equal((await gateway.prepare({ uuid: 'wrong' })).status, 400)
  assert.equal((await gateway.prepare({ name: '../../bad' })).status, 400)
  for (const name of [null, ['Ярик'], 'Ярик ', 'я'.repeat(17), 'Ярик\u200b']) {
    assert.equal((await gateway.prepare({ name })).status, 400)
  }
  assert.equal((await gateway.prepare({ name: 'Ярик_Ёж' })).status, 200)
  assert.equal((await gateway.prepare({ ip: 'not-an-ip' })).status, 400)
  assert.equal((await gateway.prepare()).status, 200)
})

test('WebSocket rejects cross-origin, wrong-IP, expired and replayed tickets', async t => {
  const gateway = await setup(t)
  const ticket = (await gateway.prepare()).body.token
  const rejected = async ws => {
    const [error] = await once(ws, 'error')
    assert.match(error.message, /403/)
  }
  await rejected(gateway.socket(ticket, 'https://other.invalid'))
  await rejected(gateway.socket(ticket, undefined, '192.0.2.11'))
  const ws = gateway.socket(ticket)
  await once(ws, 'open')
  await rejected(gateway.socket(ticket))
  ws.close()
  await once(ws, 'close')
  const expired = (await gateway.prepare()).body.token
  gateway.pending.get(expired).expires = Date.now() - 1
  await rejected(gateway.socket(expired))
})

test('browser cannot select a different player name', async t => {
  const gateway = await setup(t)
  const serverClosed = once(gateway.server, 'webplay-closed')
  const ticket = (await gateway.prepare()).body.token
  const ws = gateway.socket(ticket)
  await once(ws, 'open')
  const client = new mc.Client(false, VERSION)
  client.on('error', () => {})
  client.setSocket(createWebSocketStream(ws))
  client.write('set_protocol', { protocolVersion: PROTOCOL, serverHost: 'elsewhere.invalid', serverPort: 1, nextState: 2 })
  client.state = mc.states.LOGIN
  client.write('login_start', { username: 'AnotherPlayer', playerUUID: uuid })
  await once(ws, 'close')
  await serverClosed
  assert.equal(gateway.active.size, 0)
})

function wirePacket(state, name, params) {
  const serializer = mc.createSerializer({ state, isServer: false, version: VERSION })
  const packet = serializer.createPacketBuffer({ name, params })
  // These small test packets need only a one-byte VarInt length prefix.
  assert.ok(packet.length < 128)
  return Buffer.concat([Buffer.from([packet.length]), packet])
}

function handshake(nextState) {
  return wirePacket(mc.states.HANDSHAKING, 'set_protocol', {
    protocolVersion: PROTOCOL, serverHost: 'ignored.invalid', serverPort: 1, nextState
  })
}

async function takeoverSetup(t) {
  const upstreams = new Set()
  let logins = 0
  const target = net.createServer(socket => {
    upstreams.add(socket)
    socket.on('close', () => upstreams.delete(socket))
    const client = new mc.Client(true, VERSION, undefined, true)
    client._hasBundlePacket = false
    client.on('error', () => {})
    client.on('set_protocol', () => { client.state = mc.states.LOGIN })
    client.on('login_start', packet => {
      logins++
      target.emit('login-observed', packet)
    })
    client.setSocket(socket)
  })
  target.listen(0, '127.0.0.1')
  await once(target, 'listening')
  t.after(() => {
    for (const socket of upstreams) socket.destroy()
    target.close()
  })
  const gateway = await setup(t, { targetPort: target.address().port })
  const connect = async ticket => {
    if (!ticket) {
      const prepared = await gateway.prepare()
      assert.equal(prepared.status, 200)
      ticket = prepared.body.token
    }
    const ws = gateway.socket(ticket)
    // Keep control messages separate from binary Minecraft traffic; never log tickets.
    const controls = []
    ws.on('message', (data, binary) => { if (!binary) controls.push(data.toString()) })
    ws.on('error', () => {})
    t.after(() => ws.terminate())
    await once(ws, 'open')
    return { ws, controls }
  }
  const login = async (browser, username = name) => {
    const observed = once(target, 'login-observed')
    browser.ws.send(Buffer.concat([handshake(2), wirePacket(mc.states.LOGIN, 'login_start', {
      username, playerUUID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    })]))
    const [packet] = await observed
    assert.equal(packet.username, username)
    return packet
  }
  const rejectedLogin = async browser => {
    const closed = once(browser.ws, 'close')
    browser.ws.send(Buffer.concat([handshake(2), wirePacket(mc.states.LOGIN, 'login_start', {
      username: name, playerUUID: uuid
    })]))
    await closed
    assert.deepEqual(browser.controls, ['proxy-shutdown:' + TAKEOVER_REASON])
  }
  return { ...gateway, connect, login, rejectedLogin, get logins() { return logins } }
}

test('newest actual login replaces the old browser and old close preserves the new owner', { timeout: 10_000 }, async t => {
  const gateway = await takeoverSetup(t)
  const old = await gateway.connect()
  const packet = await gateway.login(old)
  assert.equal(packet.playerUUID, uuid)
  // This ticket predates the new player and will probe ownership after old WS cleanup.
  const stale = await gateway.prepare()
  const newest = await gateway.connect()
  const oldClosed = once(old.ws, 'close')
  const oldCleaned = once(gateway.server, 'webplay-closed')
  await gateway.login(newest)
  await Promise.all([oldClosed, oldCleaned])
  assert.deepEqual(old.controls, ['proxy-shutdown:' + TAKEOVER_REASON])
  assert.equal(newest.ws.readyState, WebSocket.OPEN)
  await gateway.rejectedLogin(await gateway.connect(stale.body.token))
  assert.equal(newest.ws.readyState, WebSocket.OPEN)
  assert.deepEqual(newest.controls, [])
  assert.equal(gateway.logins, 2)
})

test('Minecraft status pings never evict a live player or open an upstream', { timeout: 10_000 }, async t => {
  const gateway = await takeoverSetup(t)
  const live = await gateway.connect()
  await gateway.login(live)
  const status = await gateway.connect()
  const response = once(status.ws, 'message')
  status.ws.send(Buffer.concat([handshake(1), wirePacket(mc.states.STATUS, 'ping_start', {})]))
  const [data, binary] = await response
  assert.equal(binary, true)
  assert.ok(data.includes(Buffer.from('Logixy Classic')))
  assert.equal(live.ws.readyState, WebSocket.OPEN)
  assert.deepEqual(live.controls, [])
  assert.equal(gateway.logins, 1)
  const closed = once(status.ws, 'close')
  status.ws.close()
  await closed
  const replacement = await gateway.connect()
  const liveClosed = once(live.ws, 'close')
  await gateway.login(replacement)
  await liveClosed
  assert.deepEqual(live.controls, ['proxy-shutdown:' + TAKEOVER_REASON])
  assert.equal(replacement.ws.readyState, WebSocket.OPEN)
})

test('an older prepared ticket opened late cannot evict a newer active login', { timeout: 10_000 }, async t => {
  const gateway = await takeoverSetup(t)
  const older = await gateway.prepare()
  const newest = await gateway.connect()
  await gateway.login(newest)
  await gateway.rejectedLogin(await gateway.connect(older.body.token))
  assert.equal(gateway.logins, 1)
  assert.equal(newest.ws.readyState, WebSocket.OPEN)
  assert.deepEqual(newest.controls, [])
})

test('a newer ticket with a mismatched login name cannot replace a live player', { timeout: 10_000 }, async t => {
  const gateway = await takeoverSetup(t)
  const live = await gateway.connect()
  await gateway.login(live)
  const invalid = await gateway.connect()
  assert.equal(live.ws.readyState, WebSocket.OPEN)
  const closed = once(invalid.ws, 'close')
  invalid.ws.send(Buffer.concat([handshake(2), wirePacket(mc.states.LOGIN, 'login_start', {
    username: 'AnotherPlayer', playerUUID: uuid
  })]))
  await closed
  assert.equal(gateway.logins, 1)
  assert.equal(live.ws.readyState, WebSocket.OPEN)
  assert.deepEqual(live.controls, [])
  assert.equal(invalid.controls.length, 1)
  assert.ok(!invalid.controls[0].includes('LOGIXY_TAKEOVER:'))
})

test('distinct UUIDs remain connected when another player is replaced', { timeout: 10_000 }, async t => {
  const gateway = await takeoverSetup(t)
  const first = await gateway.connect()
  await gateway.login(first)
  const otherUuid = 'abcdefab-2222-4333-8444-555555555555'
  const ticket = await gateway.prepare({ uuid: otherUuid, name: 'OtherPlayer' })
  const other = await gateway.connect(ticket.body.token)
  const packet = await gateway.login(other, 'OtherPlayer')
  assert.equal(packet.playerUUID, otherUuid)
  const replacement = await gateway.connect()
  const closed = once(first.ws, 'close')
  await gateway.login(replacement)
  await closed
  assert.equal(other.ws.readyState, WebSocket.OPEN)
  assert.deepEqual(other.controls, [])
  assert.equal(replacement.ws.readyState, WebSocket.OPEN)
  assert.equal(gateway.logins, 3)
})

test('UUID case variants share one canonical player identity', { timeout: 10_000 }, async t => {
  const gateway = await takeoverSetup(t)
  const playerUuid = 'abcdefab-2222-4333-8444-555555555555'
  const oldTicket = await gateway.prepare({ uuid: playerUuid })
  const old = await gateway.connect(oldTicket.body.token)
  await gateway.login(old)
  const newTicket = await gateway.prepare({ uuid: playerUuid.toUpperCase() })
  const newest = await gateway.connect(newTicket.body.token)
  const closed = once(old.ws, 'close')
  const packet = await gateway.login(newest)
  await closed
  assert.equal(packet.playerUUID, playerUuid)
  assert.deepEqual(old.controls, ['proxy-shutdown:' + TAKEOVER_REASON])
  assert.equal(newest.ws.readyState, WebSocket.OPEN)
})

test('encrypted authenticated upstream, compression and configuration round-trip', { timeout: 15_000 }, async t => {
  const joins = new Map()
  const sessionServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname === '/session/minecraft/join') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const body = JSON.parse(raw)
      assert.equal(body.accessToken, grant)
      assert.equal(body.selectedProfile, uuid.replaceAll('-', ''))
      joins.set(body.serverId, true)
      res.writeHead(204)
      return res.end()
    }
    if (url.pathname === '/session/minecraft/hasJoined' && joins.delete(url.searchParams.get('serverId'))
      && url.searchParams.get('username') === name) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ id: uuid.replaceAll('-', ''), name, properties: [] }))
    }
    res.writeHead(403)
    res.end()
  })
  sessionServer.listen(0, '127.0.0.1')
  await once(sessionServer, 'listening')
  const host = 'http://127.0.0.1:' + sessionServer.address().port
  const original = yggdrasil.server
  // Test server uses the local session service, never real Mojang/Gravit identities.
  yggdrasil.server = options => original({ ...options, host })
  t.after(() => { yggdrasil.server = original; sessionServer.closeAllConnections(); sessionServer.close() })
  const target = mc.createServer({
    host: '127.0.0.1', port: 0, version: VERSION, 'online-mode': true,
    enforceSecureProfile: false, hideErrors: true, registryCodec: {}, keepAlive: false
  })
  await once(target, 'listening')
  t.after(() => target.close())
  let settingsReply
  const settingsConfirmed = new Promise(resolve => { settingsReply = resolve })
  target.on('login', client => {
    client.once('settings', packet => {
      assert.equal(packet.viewDistance, 4)
      settingsReply()
    })
  })
  let upstreamEncrypted = false
  let keepAliveReply
  const keepAliveConfirmed = new Promise(resolve => { keepAliveReply = resolve })
  target.on('playerJoin', client => {
    upstreamEncrypted = !!client.cipher
    assert.equal(client.username, name)
    assert.equal(client.uuid, uuid)
    client.once('keep_alive', packet => {
      assert.equal(BigInt(packet.keepAliveId), 123n)
      keepAliveReply()
    })
    client.write('keep_alive', { keepAliveId: 123n })
    client.write('entity_equipment', { entityId: 19, equipments: [2, 3, 4, 5].map(slot => ({
      slot, item: { itemCount: 1, itemId: 900 + slot, addedComponentCount: 0, removedComponentCount: 0,
        components: [], removeComponents: [] }
    })) })
    client.on('custom_payload', packet => {
      assert.equal(packet.channel, 'logixy:test')
      assert.equal(packet.data.toString(), 'browser-to-server')
      client.write('custom_payload', { channel: 'logixy:test', data: Buffer.from('server-to-browser') })
    })
  })
  const gateway = await setup(t, { sessionServer: host, targetPort: target.socketServer.address().port, loopbackSalt: key })
  const ticket = (await gateway.prepare()).body.token
  const ws = gateway.socket(ticket)
  await once(ws, 'open')
  t.after(() => ws.terminate())
  const browser = new mc.Client(false, VERSION, undefined, true)
  browser._hasBundlePacket = false
  const errors = []
  browser.on('error', error => errors.push(error.message))
  // Mirror the browser transport: text proxy replies are not game frames.
  const pongs = []
  const transport = createWebSocketStream(ws, { readableObjectMode: true })
  const push = transport.push.bind(transport)
  transport.push = data => {
    if (typeof data !== 'string') return push(data)
    pongs.push(data)
    return true
  }
  browser.setSocket(transport)
  browser.on('compress', packet => { browser.compressionThreshold = packet.threshold })
  browser.on('success', packet => {
    assert.equal(packet.uuid, uuid)
    browser.write('login_acknowledged', {})
    browser.state = mc.states.CONFIGURATION
    browser.write('settings', {
      locale: 'en_us', viewDistance: 12, chatFlags: 0, chatColors: true, skinParts: 127,
      mainHand: 1, enableTextFiltering: false, enableServerListing: true, particleStatus: 'all'
    })
  })
  browser.on('finish_configuration', () => {
    browser.write('finish_configuration', {})
    browser.state = mc.states.PLAY
    browser.write('custom_payload', { channel: 'logixy:test', data: Buffer.from('browser-to-server') })
  })
  const received = once(browser, 'custom_payload')
  const equipment = once(browser, 'entity_equipment')
  browser.write('set_protocol', { protocolVersion: PROTOCOL, serverHost: 'ignored.invalid', serverPort: 1, nextState: 2 })
  browser.state = mc.states.LOGIN
  // UUID from the browser is deliberately different and must not affect the upstream identity.
  browser.write('login_start', { username: name, playerUUID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' })
  const [packet] = await received
  assert.deepEqual((await equipment)[0].equipments.map(e => [e.slot, e.item.itemId]),
    [[2, 902], [3, 903], [4, 904], [5, 905]])
  assert.equal(packet.data.toString(), 'server-to-browser')
  assert.equal(browser.cipher, null) // browser leg is secured by WSS in production
  assert.equal(upstreamEncrypted, true)
  // The fake browser never answers keep-alive. The gateway must do it itself.
  await keepAliveConfirmed
  await settingsConfirmed
  const receivedProbe = once(browser, 'ping_response')
  const serverPlayer = Object.values(target.clients)[0]
  let ticks = 0
  serverPlayer.on('tick_end', () => ticks++)
  serverPlayer.on('ping_request', p => serverPlayer.write('ping_response', p))
  for (let i = 1; i <= 50; i++) {
    ws.send('ping:' + i)
    browser.write('tick_end', {})
  }
  ws.send('unrecognized control')
  browser.write('ping_request', { id: 12345n })
  const [reply] = await receivedProbe
  assert.equal(BigInt(reply.id), 12345n)
  assert.equal(ticks, 50)
  assert.deepEqual(pongs, Array.from({length:50}, (_, i) => 'pong:' + (i + 1)))
  assert.deepEqual(errors, [])
  ws.close()
  await once(ws, 'close')
})

test('diagnostic reports require the service key and an authenticated profile', async t => {
  const gateway = await setup(t)
  const url = 'http://' + gateway.address + '/internal/client-report'
  const send = async (value, authorization) => fetch(url, {
    method: 'POST', headers: { authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(value)
  })
  const value = { uuid, name, report: { kind: 'js-error', message: 'Test failure', phase: 'play' } }
  assert.equal((await send(value, 'Bearer wrong')).status, 403)
  assert.equal((await send({ ...value, uuid: 'wrong' }, 'Bearer ' + key)).status, 400)
  assert.equal((await send(value, 'Bearer ' + key)).status, 202)
})
