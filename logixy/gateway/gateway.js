'use strict'

const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const net = require('node:net')
const crypto = require('node:crypto')
const mc = require('minecraft-protocol')
const { Duplex } = require('node:stream')
const { WebSocketServer } = require('ws')
const encrypt = require('minecraft-protocol/src/client/encrypt')

// The pinned web-client supports 26.1. ViaVersion/ViaBackwards translate on Classic 26.3.
const VERSION = '26.1'
const PROTOCOL = require('minecraft-data')(VERSION)?.version.version
if (PROTOCOL !== 775) throw new Error('Expected web-client 26.1 protocol 775; review dependencies before updating')
const ROOT = '/webplay'
const ORIGIN = 'https://logixy.net'
const TOKEN = /^[0-9a-f]{64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const reason = 'Не удалось подключиться к Classic. Откройте игру через сайт повторно.'
const TAKEOVER_REASON = 'LOGIXY_TAKEOVER:Игра продолжена в другом браузере или на другом устройстве.'

function loopbackFor(ip, salt) {
  const hash = crypto.createHmac('sha256', salt).update(ip).digest()
  return `127.${1 + hash[0] % 254}.${hash[1]}.${1 + hash[2] % 254}`
}

// The web client's pingProxy sends text on the same socket as Minecraft.
// Only binary data belongs in the length-prefixed protocol stream.
function gameStream(ws) {
  const stream = new Duplex({
    highWaterMark: 1024 * 1024,
    read() { if (ws.isPaused) ws.resume() },
    write(chunk, encoding, done) { ws.send(chunk, { binary: true }, done) },
    final(done) { ws.close(); done() }
  })
  ws.on('message', (data, binary) => {
    if (stream.destroyed) return
    if (!binary) {
      if (data.length <= 24 && ws.readyState === 1) {
        const match = /^ping:([0-9]{1,18})$/.exec(data.toString())
        if (match) ws.send('pong:' + match[1])
      }
      return
    }
    if (!stream.push(data)) ws.pause()
  })
  ws.once('close', () => stream.push(null))
  return stream
}

function bridge(ws, identity, options = {}) {
  const front = new mc.Client(true, VERSION, undefined, true)
  front._hasBundlePacket = false
  const stream = gameStream(ws)
  let upstream
  let leaveVoice
  let closed = false
  let started = false
  let success = false
  const event = (name, details = {}) => options.onEvent?.(name, { phase: front.state, ...details })
  const loginTimer = setTimeout(() => {
    event('login_timeout')
    close('Время входа истекло. Откройте игру через сайт повторно.')
  }, 45_000)
  const close = (message) => {
    if (closed) return
    closed = true
    leaveVoice?.()
    clearTimeout(loginTimer)
    if (message && ws.readyState === 1) ws.send('proxy-shutdown:' + message)
    if (ws.readyState === 1) {
      ws.close(1000)
      // Destroying the WS stream immediately would discard the close/reason frames.
      const timer = setTimeout(() => ws.terminate(), 1500).unref()
      ws.once('close', () => { clearTimeout(timer); stream.destroy() })
    } else stream.destroy()
    if (upstream) {
      upstream.socket?.destroy()
      upstream.serializer?.destroy()
      upstream.deserializer?.destroy()
    }
  }
  const fail = error => {
    event('transport_error', { error: error?.name || 'Error', code: String(error?.code || '').slice(0, 60),
      field: String(error?.field || '').slice(0, 100) })
    close(reason)
  }
  ws.on('error', fail)
  ws.on('close', (code) => { event('websocket_closed', { code }); close() })
  stream.on('error', fail)
  front.on('error', fail)
  front.on('end', () => close())

  front.on('set_protocol', packet => {
    if (front.state !== mc.states.HANDSHAKING || packet.protocolVersion !== PROTOCOL
      || ![1, 2].includes(packet.nextState)) return fail()
    front.state = packet.nextState === 1 ? mc.states.STATUS : mc.states.LOGIN
    event('minecraft_handshake')
  })
  front.on('ping_start', () => {
    if (front.state !== mc.states.STATUS) return fail()
    front.write('server_info', { response: JSON.stringify({
      version: { name: 'Logixy Classic (web 26.1)', protocol: PROTOCOL },
      players: { max: 100, online: 0 },
      description: { text: 'Logixy Classic — вход через учётную запись сайта' },
      enforcesSecureChat: false
    }) })
  })
  front.on('ping', packet => {
    if (front.state === mc.states.STATUS) front.write('ping', packet)
  })
  front.on('login_start', packet => {
    if (closed) return
    if (started || front.state !== mc.states.LOGIN || packet.username !== identity.name) return fail()
    started = true
    if (event('minecraft_login_started') === false) {
      close(TAKEOVER_REASON)
      return
    }
    upstream = new mc.Client(false, VERSION, undefined, true)
    upstream._hasBundlePacket = false
    upstream.username = identity.name
    upstream.uuid = identity.uuid
    upstream.session = { selectedProfile: { id: identity.uuid.replaceAll('-', ''), name: identity.name } }
    upstream.on('error', fail)
    upstream.on('end', endReason => { event('upstream_ended', { reason: String(endReason).slice(0, 80) }); close() })
    encrypt(upstream, {
      haveCredentials: true,
      accessToken: identity.accessToken,
      sessionServer: options.sessionServer || 'http://127.0.0.1:9275'
    })
    // The gateway is the upstream Minecraft endpoint. Reply promptly even while a mobile
    // browser's main thread is busy meshing chunks; still forward requests to its watchdog.
    upstream.on('keep_alive', packet => upstream.write('keep_alive', packet))
    // The protocol decoder clears each continuation bit in the original
    // equipment buffer. Re-encode the decoded list instead of forwarding it.
    upstream.on('entity_equipment', packet => {
      if (!closed && front.state === mc.states.PLAY) front.write('entity_equipment', packet)
    })
    upstream.on('raw', (buffer, meta) => {
      if (closed || meta.name === 'encryption_begin' || meta.name === 'entity_equipment') return
      if (ws.bufferedAmount > 16 * 1024 * 1024) {
        event('browser_backpressure', { bufferedBytes: ws.bufferedAmount })
        return fail()
      }
      if (meta.name === 'success') {
        // Never allow an upstream profile to silently change the website identity.
        // The UUID/name were also checked by LaunchServer before issuing the grant.
        success = true
      }
      front.writeRaw(buffer)
      if (meta.name === 'compress' || meta.name === 'set_compression') {
        const packet = upstream.deserializer.parsePacketBuffer(buffer).data.params
        front.compressionThreshold = packet.threshold
        upstream.compressionThreshold = packet.threshold
      }
    })
    upstream.on('success', packet => {
      if (packet.uuid.toLowerCase() !== identity.uuid.toLowerCase() || packet.username !== identity.name) return fail()
      event('gravit_login_verified')
      leaveVoice = options.attachVoice?.(front, upstream, identity)
    })
    const target = {
      host: options.targetHost || '127.0.0.1',
      port: options.targetPort || 3939
    }
    // Keep distinct website IPs distinct for server-side connection limits.
    // This is NOT public-IP forwarding: existing /ban-ip entries still need separate consideration.
    if (options.loopbackSalt) target.localAddress = loopbackFor(identity.ip, options.loopbackSalt)
    const socket = net.createConnection(target)
    upstream.setSocket(socket)
    upstream.once('connect', () => {
      event('classic_tcp_connected')
      upstream.write('set_protocol', {
        protocolVersion: PROTOCOL,
        serverHost: 'play.logixy.net',
        serverPort: 3939,
        nextState: 2
      })
      upstream.state = mc.states.LOGIN
      // Discard the browser's supplied UUID and any client-provided authentication data.
      upstream.write('login_start', { username: identity.name, playerUUID: identity.uuid })
    })
  })
  front.on('raw', (buffer, meta) => {
    if (closed || [mc.states.HANDSHAKING, mc.states.STATUS].includes(meta.state) || meta.name === 'login_start') return
    if (!upstream || upstream.ended || meta.state !== upstream.state) return fail()
    if (meta.name === 'keep_alive') return // Already answered by the authenticated gateway.
    if (leaveVoice && meta.name === 'custom_payload' &&
        front.deserializer.parsePacketBuffer(buffer).data.params.channel === 'minecraft-web-client:voice-chat') return
    if (meta.name === 'settings') {
      const settings = front.deserializer.parsePacketBuffer(buffer).data.params
      const limit = options.webViewDistance || 4
      if (settings.viewDistance > limit) {
        event('view_distance_limited', { requested: settings.viewDistance, limit })
        upstream.write('settings', { ...settings, viewDistance: limit })
        return
      }
    }
    if (meta.state === mc.states.LOGIN && (meta.name !== 'login_acknowledged' || !success)) return fail()
    upstream.writeRaw(buffer)
    if (meta.name === 'login_acknowledged' || meta.name === 'configuration_acknowledged') {
      front.state = mc.states.CONFIGURATION
      upstream.state = mc.states.CONFIGURATION
    } else if (meta.state === mc.states.CONFIGURATION && meta.name === 'finish_configuration') {
      front.state = mc.states.PLAY
      upstream.state = mc.states.PLAY
      clearTimeout(loginTimer)
      event('play_ready')
    }
  })
  // Publish teardown before attaching the readable transport: buffered login packets
  // must not race the gateway's registration of the connection's close callback.
  options.onReady?.(close)
  front.setSocket(stream)
  return { close, front, get upstream() { return upstream } }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

async function body(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 12 * 1024) throw new Error('Too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

function scrub(value, limit = 500) {
  return String(value || '').replace(/\b[0-9a-f]{48,}\b/gi, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(?:https?|wss?):\/\/[^\s)]+/g, url => url.split('?')[0].split('#')[0])
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').slice(0, limit)
}

function appendDiagnostic(config, file, record) {
  if (!config.logDir) return
  const target = path.join(config.logDir, file)
  try {
    fs.mkdirSync(config.logDir, { recursive: true, mode: 0o750 })
    if (fs.existsSync(target) && fs.statSync(target).size >= 5 * 1024 * 1024) {
      for (let i = 2; i >= 0; i--) {
        const from = i === 0 ? target : target + '.' + i
        if (fs.existsSync(from)) fs.renameSync(from, target + '.' + (i + 1))
      }
    }
    fs.appendFileSync(target, JSON.stringify({ time: new Date().toISOString(), ...record }) + '\n', { mode: 0o600 })
  } catch { console.warn('Webplay diagnostic log unavailable') }
}

function createGateway(config) {
  const pending = new Map()
  const active = new Map()
  const players = new Map()
  let generation = 0
  const rate = new Map()
  const reportRate = new Map()
  const clientDir = path.resolve(config.clientDir)
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false })
  const trackHeartbeat = ws => {
    ws.alive = true
    ws.on('pong', () => { ws.alive = true })
  }
  const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
    '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ttf': 'font/ttf',
    '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.zip': 'application/zip'
  }
  const purge = setInterval(() => {
    const now = Date.now()
    for (const [key, value] of pending) if (value.expires <= now) pending.delete(key)
    for (const [key, value] of rate) if (value.since + 60_000 <= now) rate.delete(key)
    for (const [key, value] of reportRate) if (value.since + 60_000 <= now) reportRate.delete(key)
  }, 5000).unref()
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (url.pathname === '/health' && req.method === 'GET') {
        return json(res, 200, { service: 'logixy-classic-webplay', version: VERSION, protocol: PROTOCOL,
          pending: pending.size, active: active.size })
      }
      if (['/internal/prepare', '/internal/client-report'].includes(url.pathname) && req.method === 'POST') {
        const actual = Buffer.from(req.headers.authorization || '')
        const expected = Buffer.from('Bearer ' + config.gatewayKey)
        if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return json(res, 403, {})
        const value = await body(req)
        if (url.pathname === '/internal/client-report') {
          if (!UUID.test(value.uuid) || typeof value.name !== 'string' || !/^[A-Za-z0-9_А-Яа-яЁё]{1,16}$/.test(value.name)) return json(res, 400, {})
          const now = Date.now()
          const previous = reportRate.get(value.uuid)
          if (previous && previous.since + 60_000 > now && previous.count >= 12) return json(res, 429, {})
          if (!previous || previous.since + 60_000 <= now) reportRate.set(value.uuid, { since: now, count: 1 })
          else previous.count++
          const report = value.report || {}
          const details = {}
          for (const key of ['phase', 'browser', 'renderer', 'diagnosticId']) details[key] = scrub(report[key], 100)
          for (const key of ['uptimeMs', 'heapUsedMb', 'heapLimitMb', 'deviceMemoryGb', 'gapMs', 'closeCode']) {
            if (Number.isFinite(report[key])) details[key] = Math.max(0, Math.min(report[key], 1e10))
          }
          details.hidden = !!report.hidden
          appendDiagnostic(config, 'client-crashes.jsonl', {
            user: { uuid: value.uuid, name: value.name }, kind: scrub(report.kind, 50),
            message: scrub(report.message, 700), stack: scrub(report.stack, 2500), ...details
          })
          return json(res, 202, { accepted: true })
        }
        if (!TOKEN.test(value.accessToken) || !UUID.test(value.uuid)
          || typeof value.name !== 'string' || !/^[A-Za-z0-9_А-Яа-яЁё]{1,16}$/.test(value.name) || !net.isIP(value.ip)) return json(res, 400, {})
        if (pending.size + active.size >= 24) return json(res, 503, { error: 'Слишком много подключений' })
        const now = Date.now()
        const count = rate.get(value.ip)
        if (count && count.since + 60_000 > now && count.count >= 12) return json(res, 429, {})
        if (!count || count.since + 60_000 <= now) rate.set(value.ip, { since: now, count: 1 })
        else count.count++
        const perIp = [...pending.values(), ...active.values()].filter(p => p.ip === value.ip).length
        if (perIp >= 4) return json(res, 429, {})
        const token = crypto.randomBytes(32).toString('hex')
        const diagnosticId = crypto.randomBytes(8).toString('hex')
        pending.set(token, { ...value, uuid: value.uuid.toLowerCase(), diagnosticId, generation: ++generation, expires: now + 15_000 })
        return json(res, 200, { token, diagnosticId, remote: { address: 'play.logixy.net', port: 3939 } })
      }
      if (!['GET', 'HEAD'].includes(req.method) || !url.pathname.startsWith(ROOT + '/client/')) return json(res, 404, {})
      const relative = decodeURIComponent(url.pathname.slice((ROOT + '/client/').length)) || 'index.html'
      const file = path.resolve(clientDir, relative)
      if (!file.startsWith(clientDir + path.sep) || relative.includes('\0')) return json(res, 403, {})
      const stat = await fs.promises.stat(file).catch(() => null)
      if (!stat?.isFile()) return json(res, 404, {})
      res.writeHead(200, {
        'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': /\.(html|json)$/.test(file) ? 'no-cache' : 'public, max-age=3600',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      })
      if (req.method === 'HEAD') return res.end()
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
    } catch { if (!res.headersSent) json(res, 400, {}); else res.destroy() }
  })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {})
    const url = new URL(req.url, 'http://localhost')
    // Only the local Nginx can reach this listener. Never trust a browser-supplied forwarding header.
    const ip = req.headers['x-real-ip']
    if (req.headers.origin !== ORIGIN || !net.isIP(ip || '')) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    if (url.pathname === ROOT + '/api/vm/net/ping') {
      return wss.handleUpgrade(req, socket, head, ws => {
        trackHeartbeat(ws)
        const timer = setTimeout(() => ws.terminate(), 5000)
        ws.on('message', data => ws.send(data))
        ws.on('error', () => {})
        ws.on('close', () => clearTimeout(timer))
      })
    }
    const token = url.searchParams.get('token') || ''
    const value = pending.get(token)
    if (url.pathname !== ROOT + '/api/vm/net/socket' || !TOKEN.test(token) || !value
      || value.ip !== ip || value.expires <= Date.now()) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    pending.delete(token)
    wss.handleUpgrade(req, socket, head, ws => {
      trackHeartbeat(ws)
      const connection = { ip, uuid: value.uuid, generation: value.generation, diagnosticId: value.diagnosticId, close: null }
      active.set(token, connection)
      ws.once('close', () => {
        active.delete(token)
        if (players.get(value.uuid) === connection) players.delete(value.uuid)
        server.emit('webplay-closed')
      })
      const context = { diagnosticId: value.diagnosticId, user: { uuid: value.uuid, name: value.name } }
      appendDiagnostic(config, 'connections.jsonl', { event: 'websocket_opened', ...context })
      try {
        bridge(ws, value, { ...config, onReady: close => { connection.close = close }, onEvent: (event, details) => {
          if (event === 'minecraft_login_started') {
            const previous = players.get(value.uuid)
            // Only a real login may replace a player, never a server-list status ping.
            if (previous && previous.generation > connection.generation) {
              connection.close?.(TAKEOVER_REASON)
              return false
            }
            players.set(value.uuid, connection)
            if (previous && previous !== connection) {
              appendDiagnostic(config, 'connections.jsonl', {
                event: 'browser_session_replaced', ...context, previousDiagnosticId: previous.diagnosticId
              })
              previous.close?.(TAKEOVER_REASON)
            }
          }
          appendDiagnostic(config, 'connections.jsonl', { event, ...context, ...details })
          return true
        } })
      } catch { ws.terminate() }
    })
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 10_000
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.alive === false) { ws.terminate(); continue }
      ws.alive = false
      ws.ping()
    }
  }, 25_000).unref()
  server.on('close', () => {
    clearInterval(purge)
    clearInterval(heartbeat)
    for (const ws of wss.clients) ws.terminate()
  })
  return { server, pending, active }
}

if (require.main === module) {
  const config = JSON.parse(fs.readFileSync(process.env.WEBPLAY_CONFIG || '/home/logic/classic-webplay/config.json'))
  if (process.env.LIVEKIT_CONFIG) {
    config.attachVoice = require('./voice').createVoice(JSON.parse(fs.readFileSync(process.env.LIVEKIT_CONFIG)))
  }
  const { server } = createGateway(config)
  server.listen(config.port || 8092, '127.0.0.1', () => console.log('Logixy Classic webplay listening on loopback; protocol ' + PROTOCOL))
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 3000).unref()
  })
}

module.exports = { createGateway, bridge, loopbackFor, scrub, VERSION, PROTOCOL, TAKEOVER_REASON }
