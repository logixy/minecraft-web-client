'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { installTakeover } = require('../../site/logixy-ui')

const takeover = 'proxy-shutdown:LOGIXY_TAKEOVER:'
const destination = '/webplay/client/?logixy=taken-over'

class Events {
  constructor () { this.listeners = new Map() }
  addEventListener (type, fn, options = {}) {
    const listeners = this.listeners.get(type) || []
    listeners.push({ fn, once: options.once === true })
    this.listeners.set(type, listeners)
  }
  emit (type, values = {}) {
    const event = { type, target: this, ...values }
    for (const entry of [...(this.listeners.get(type) || [])]) {
      if (entry.once) {
        this.listeners.set(type, this.listeners.get(type).filter(value => value !== entry))
      }
      entry.fn.call(this, event)
    }
    if (typeof this['on' + type] === 'function') this['on' + type](event)
    return event
  }
}

class Element extends Events {
  constructor (tagName) {
    super()
    this.tagName = tagName
    this.style = {}
    this.children = []
    this.textContent = ''
  }
  appendChild (child) { this.children.push(child); return child }
  append (...children) { this.children.push(...children) }
}

function setup (options = {}) {
  const sockets = []
  class NativeWebSocket extends Events {
    constructor (...args) {
      super()
      this.args = args
      this.sent = []
      this.closed = []
      this.readyState = NativeWebSocket.OPEN
      sockets.push(this)
    }
    send (data) { this.sent.push(data) }
    close (...args) { this.closed.push(args) }
  }
  for (const [name, value] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) {
    Object.defineProperty(NativeWebSocket, name, { value, enumerable: true })
    Object.defineProperty(NativeWebSocket.prototype, name, { value, enumerable: true })
  }
  const storage = new Map([
    ['reconnectOptions', '{"autoConnect":true,"ip":"example.invalid"}'],
    ['preferences', '{"volume":0.5}'],
    ['other-session', 'keep']
  ])
  const removals = []
  const replacements = []
  const url = new URL(options.href || 'https://logixy.net/webplay/client/')
  const document = new Events()
  document.readyState = options.readyState || 'complete'
  document.body = new Element('body')
  document.createElement = tagName => new Element(tagName)
  const win = {
    document,
    WebSocket: NativeWebSocket,
    sessionStorage: {
      removeItem (key) {
        removals.push(key)
        if (options.storageError) throw new Error('Storage unavailable')
        storage.delete(key)
      }
    },
    location: {
      href: url.href,
      origin: url.origin,
      replace: value => replacements.push(value)
    }
  }
  installTakeover(win)
  return { win, document, NativeWebSocket, sockets, storage, removals, replacements }
}

function assertOnlyReconnectRemoved (s) {
  assert.deepEqual(s.removals, ['reconnectOptions'])
  assert.equal(s.storage.has('reconnectOptions'), false)
  assert.deepEqual([...s.storage], [
    ['preferences', '{"volume":0.5}'],
    ['other-session', 'keep']
  ])
}

function assertNoAutoconnect (path) {
  const url = new URL(path, 'https://logixy.net')
  assert.equal(url.pathname, '/webplay/client/')
  assert.deepEqual([...url.searchParams], [['logixy', 'taken-over']])
  assert.equal(url.hash, '')
}

test('takeover watches both same-origin gateway paths, including relative URLs and queries', () => {
  for (const path of [
    'wss://logixy.net/api/vm/net/socket',
    'wss://logixy.net/webplay/api/vm/net/socket?token=example',
    '/api/vm/net/socket?token=example',
    '/webplay/api/vm/net/socket'
  ]) {
    const s = setup()
    const socket = new s.win.WebSocket(path)
    assert.deepEqual(s.replacements, [])
    socket.emit('message', { data: takeover })
    assert.deepEqual(s.replacements, [destination])
    assertOnlyReconnectRemoved(s)
    assertNoAutoconnect(s.replacements[0])
    assert.equal(s.sockets.length, 1)
    assert.deepEqual(socket.closed, [])
  }
})

test('same-origin comparison honors protocol and port rather than host substrings', () => {
  const accepted = setup({ href: 'http://logixy.net:8080/webplay/client/' })
  new accepted.win.WebSocket('ws://logixy.net:8080/api/vm/net/socket')
    .emit('message', { data: takeover })
  assert.deepEqual(accepted.replacements, [destination])

  for (const url of [
    'wss://third-party.invalid/api/vm/net/socket',
    'wss://logixy.net.attacker.invalid/webplay/api/vm/net/socket',
    'wss://logixy.net:444/api/vm/net/socket',
    'ws://logixy.net/api/vm/net/socket'
  ]) {
    const s = setup()
    new s.win.WebSocket(url).emit('message', { data: takeover })
    assert.deepEqual(s.removals, [])
    assert.deepEqual(s.replacements, [])
    assert.equal(s.storage.has('reconnectOptions'), true)
  }
})

test('unrelated WebSocket paths do not react to takeover text', () => {
  for (const path of [
    '/chat',
    '/api/vm/net/ping',
    '/api/vm/net/socket/extra',
    '/unrelated/api/vm/net/socket',
    '/webplay/api/vm/net/socket/',
    '/api/vm/net/socket-other',
    '/api/vm/net/Socket'
  ]) {
    const s = setup()
    const socket = new s.win.WebSocket(path)
    socket.emit('message', { data: takeover })
    assert.deepEqual(s.removals, [])
    assert.deepEqual(s.replacements, [])
  }
})

test('only the exact case-sensitive shutdown prefix triggers, with optional reason text', () => {
  const s = setup()
  const socket = new s.win.WebSocket('/api/vm/net/socket')
  for (const data of [
    '', 'ping', 'pong', 'proxy-shutdown:maintenance',
    'proxy-shutdown:LOGIXY_TAKEOVER',
    'proxy-shutdown:logixy_takeover:',
    ' proxy-shutdown:LOGIXY_TAKEOVER:',
    'prefix:' + takeover,
    JSON.stringify({ message: takeover })
  ]) socket.emit('message', { data })
  assert.deepEqual(s.removals, [])
  assert.deepEqual(s.replacements, [])
  socket.emit('message', { data: takeover + 'Game continued on another device' })
  assert.deepEqual(s.replacements, [destination])
  assertOnlyReconnectRemoved(s)
})

test('binary, boxed-string and non-message ping events cannot trigger takeover', () => {
  const s = setup()
  const socket = new s.win.WebSocket('/webplay/api/vm/net/socket')
  for (const data of [
    Buffer.from(takeover),
    new TextEncoder().encode(takeover),
    new TextEncoder().encode(takeover).buffer,
    new Blob([takeover]),
    new String(takeover),
    { toString: () => takeover },
    null,
    undefined
  ]) socket.emit('message', { data })
  socket.emit('ping', { data: takeover })
  socket.emit('open', { data: takeover })
  socket.emit('close', { data: takeover })
  assert.deepEqual(s.removals, [])
  assert.deepEqual(s.replacements, [])
})

test('WebSocket proxy preserves constants, prototype, constructor arguments and subclassing', () => {
  const s = setup()
  assert.notEqual(s.win.WebSocket, s.NativeWebSocket)
  assert.equal(s.win.WebSocket.prototype, s.NativeWebSocket.prototype)
  for (const [name, value] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) {
    assert.equal(s.win.WebSocket[name], value)
    assert.deepEqual(Object.getOwnPropertyDescriptor(s.win.WebSocket, name),
      Object.getOwnPropertyDescriptor(s.NativeWebSocket, name))
  }
  const url = new URL('wss://logixy.net/webplay/api/vm/net/socket')
  const protocols = ['binary', 'minecraft']
  const socket = new s.win.WebSocket(url, protocols)
  assert.equal(socket.args[0], url)
  assert.equal(socket.args[1], protocols)
  assert.equal(Object.getPrototypeOf(socket), s.NativeWebSocket.prototype)
  assert.ok(socket instanceof s.NativeWebSocket)
  assert.ok(socket instanceof s.win.WebSocket)
  assert.equal(socket.OPEN, 1)
  socket.send('payload')
  socket.close(1000, 'done')
  assert.deepEqual(socket.sent, ['payload'])
  assert.deepEqual(socket.closed, [[1000, 'done']])
  class CustomSocket extends s.win.WebSocket {}
  const custom = new CustomSocket('/api/vm/net/socket')
  assert.ok(custom instanceof CustomSocket)
  assert.ok(custom instanceof s.NativeWebSocket)
  assert.equal(Object.getPrototypeOf(custom), CustomSocket.prototype)
  custom.emit('message', { data: takeover })
  assert.deepEqual(s.replacements, [destination])
})

test('takeover observer preserves other listeners, onmessage and the original message object', () => {
  const s = setup()
  const socket = new s.win.WebSocket('/api/vm/net/socket')
  const deliveries = []
  socket.addEventListener('message', event => deliveries.push(['first', event]))
  socket.addEventListener('message', event => deliveries.push(['second', event]))
  socket.onmessage = event => deliveries.push(['property', event])
  for (const data of ['pong', new Uint8Array([0, 1]), takeover]) {
    const event = socket.emit('message', { data })
    assert.deepEqual(deliveries.splice(0), [
      ['first', event], ['second', event], ['property', event]
    ])
    assert.equal(event.data, data)
  }
  assert.deepEqual(s.replacements, [destination])
  assertOnlyReconnectRemoved(s)
})

test('storage failures do not prevent takeover navigation or swallow message delivery', () => {
  const s = setup({ storageError: true })
  const socket = new s.win.WebSocket('/api/vm/net/socket')
  const delivered = []
  socket.addEventListener('message', event => delivered.push(event.data))
  assert.doesNotThrow(() => socket.emit('message', { data: takeover }))
  assert.deepEqual(s.removals, ['reconnectOptions'])
  assert.deepEqual(s.replacements, [destination])
  assert.deepEqual(delivered, [takeover])
})

test('taken-over screen clears reconnect state but never starts sockets or navigation automatically', () => {
  const s = setup({ href: 'https://logixy.net' + destination })
  assertOnlyReconnectRemoved(s)
  assert.deepEqual(s.replacements, [])
  assert.deepEqual(s.sockets, [])
  assert.equal(s.document.body.children.length, 1)
  const box = s.document.body.children[0]
  assert.equal(box.tagName, 'section')
  const card = box.children[0]
  assert.deepEqual(card.children.map(child => child.tagName), ['h2', 'p', 'button'])
  const [title, text, button] = card.children
  assert.equal(title.textContent, 'Игра продолжена на другом устройстве')
  assert.match(text.textContent, /отключена/)
  assert.equal(button.textContent, 'Вернуть игру сюда')
  button.onclick()
  assert.deepEqual(s.replacements, ['/webplay/'])
  assert.deepEqual(s.sockets, [])
  assert.deepEqual(s.removals, ['reconnectOptions'])
})

test('loading document waits for DOMContentLoaded and mounts the notice only once', () => {
  const s = setup({
    href: 'https://logixy.net' + destination,
    readyState: 'loading'
  })
  assertOnlyReconnectRemoved(s)
  assert.equal(s.document.body.children.length, 0)
  assert.deepEqual(s.sockets, [])
  assert.deepEqual(s.replacements, [])
  s.document.emit('DOMContentLoaded')
  s.document.emit('DOMContentLoaded')
  assert.equal(s.document.body.children.length, 1)
  const button = s.document.body.children[0].children[0].children[2]
  button.onclick()
  assert.deepEqual(s.replacements, ['/webplay/'])
})

test('only the exact taken-over query value installs a notice or clears stored reconnect state', () => {
  for (const suffix of ['', '?logixy=other', '?logixy=taken-over-extra', '#logixy=taken-over']) {
    const s = setup({ href: 'https://logixy.net/webplay/client/' + suffix })
    assert.equal(s.document.body.children.length, 0)
    assert.deepEqual(s.removals, [])
    assert.deepEqual(s.replacements, [])
    assert.deepEqual(s.sockets, [])
  }
})

test('taken-over notice still renders and restore works when session storage is unavailable', () => {
  const s = setup({
    href: 'https://logixy.net' + destination,
    storageError: true
  })
  assert.deepEqual(s.removals, ['reconnectOptions'])
  assert.equal(s.document.body.children.length, 1)
  assert.deepEqual(s.replacements, [])
  s.document.body.children[0].children[0].children[2].onclick()
  assert.deepEqual(s.replacements, ['/webplay/'])
  assert.deepEqual(s.sockets, [])
})
