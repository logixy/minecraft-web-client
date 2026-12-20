'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { install } = require('../../site/logixy-inventory-diagnostics')

class Events {
  constructor () { this.listeners = new Map() }
  addEventListener (type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), fn])
  }
  removeEventListener (type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter(value => value !== fn))
  }
  emit (type, values = {}) {
    const event = { type, isTrusted: true, ...values }
    for (const fn of this.listeners.get(type) || []) fn(event)
    return event
  }
  count () { return [...this.listeners.values()].reduce((sum, list) => sum + list.length, 0) }
}

function setup (options = {}) {
  const win = new Events()
  const records = []
  const storage = options.storage || new Map()
  const timers = new Map()
  const frames = new Map()
  const intervals = new Map()
  let time = 0
  let id = 0
  win.document = new Events()
  win.document.hidden = false
  win.activeModalStack = options.stack || []
  win.performance = { now: () => time }
  win.sessionStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key)
  }
  if (options.storageDenied) {
    for (const key of Object.keys(win.sessionStorage)) {
      win.sessionStorage[key] = () => { throw Error('storage denied') }
    }
  }
  win.logixyReportClientIssue = (kind, message) => records.push({ kind, message })
  win.setTimeout = fn => { timers.set(++id, fn); return id }
  win.clearTimeout = key => timers.delete(key)
  win.requestAnimationFrame = fn => { frames.set(++id, fn); return id }
  win.cancelAnimationFrame = key => frames.delete(key)
  win.setInterval = (fn, delay) => {
    assert.equal(delay, 500)
    intervals.set(++id, fn)
    return id
  }
  win.clearInterval = key => intervals.delete(key)
  const dispose = install(win)
  function flush (map) {
    const callbacks = [...map.values()]
    map.clear()
    for (const fn of callbacks) fn()
  }
  return {
    win, records, storage, timers, frames, intervals, dispose,
    advance: ms => { time += ms },
    poll: () => { for (const fn of intervals.values()) fn() },
    task: () => flush(timers),
    frame: () => flush(frames),
    open () {
      win.activeModalStack = [{ reactType: 'player_win:inventory' }]
      this.poll()
    },
    kinds: () => records.map(record => record.kind)
  }
}

test('reports top inventory lifecycle without reading or reporting inventory details', () => {
  const s = setup()
  const modal = { reactType: 'player_win:private-value' }
  Object.defineProperty(modal, 'slots', { get () { throw Error('must not inspect slots') } })
  s.win.activeModalStack = [modal]
  s.poll()
  s.poll()
  s.win.activeModalStack.push({ reactType: 'settings' })
  s.poll()
  assert.deepEqual(s.kinds(), ['inventory-open', 'inventory-close'])
  assert.equal(JSON.stringify(s.records).includes('private-value'), false)
  s.dispose()
})

test('only trusted inventory interactions are observed and native event remains untouched', () => {
  const s = setup()
  s.win.emit('pointerdown')
  s.open()
  s.win.emit('pointerdown', { isTrusted: false })
  assert.equal(s.storage.size, 0)
  const event = Object.freeze({
    type: 'pointerdown',
    isTrusted: true,
    get target () { throw Error('must not inspect target') },
    preventDefault () { throw Error('must not suppress native event') },
    stopPropagation () { throw Error('must not suppress native event') },
    stopImmediatePropagation () { throw Error('must not suppress native event') }
  })
  for (const fn of s.win.listeners.get('pointerdown')) fn(event)
  s.win.emit('pointerdown')
  assert.equal(s.kinds().filter(kind => kind === 'inventory-interaction').length, 1)
  assert.equal(s.storage.size, 1)
  assert.equal(s.frames.size, 1)
  s.task()
  s.frame()
  assert.equal(s.storage.size, 0)
  assert.equal(s.kinds().includes('inventory-response-delayed'), false)
  s.dispose()
})

test('a later pointerdown is probed even after first interaction was already reported', () => {
  const s = setup()
  s.open()
  s.win.emit('pointerdown')
  s.frame()
  s.win.emit('pointerdown')
  s.advance(2001)
  s.task()
  s.frame()
  assert.equal(s.kinds().filter(kind => kind === 'inventory-response-delayed').length, 1)
  assert.equal(s.kinds().filter(kind => kind === 'inventory-interaction').length, 1)
  assert.equal(s.storage.size, 0)
  s.dispose()
})

test('delayed frame alone reports once and exactly 2000 ms is not over the threshold', () => {
  const s = setup()
  s.open()
  s.win.emit('pointerdown')
  s.advance(2000)
  s.task()
  assert.equal(s.kinds().includes('inventory-response-delayed'), false)
  s.advance(1)
  s.frame()
  assert.equal(s.kinds().filter(kind => kind === 'inventory-response-delayed').length, 1)
  s.dispose()
})

test('generic pending marker survives a missing frame and is consumed on next install', () => {
  const storage = new Map([['unrelated-auth-key', 'untouched']])
  const first = setup({ storage })
  first.open()
  first.win.emit('pointerdown')
  const next = setup({ storage })
  assert.deepEqual(next.kinds(), ['inventory-previous-pending'])
  assert.match(next.records[0].message, /possible navigation, reload or stall/)
  assert.deepEqual([...storage], [['unrelated-auth-key', 'untouched']])
  next.dispose()
  first.dispose()
})

test('drag classification is generic and resets for a new inventory window', () => {
  const s = setup()
  s.open()
  s.win.emit('dragstart')
  assert.equal(s.records.at(-1).message, 'Inventory first interaction: drag')
  assert.equal(s.storage.size, 0)
  s.advance(1001)
  s.open()
  s.win.emit('pointerdown')
  assert.equal(s.records.at(-1).message, 'Inventory first interaction: click')
  s.dispose()
})

test('backgrounding cancels probes without a misleading delayed response report', () => {
  const s = setup()
  s.open()
  s.win.emit('pointerdown')
  s.win.document.hidden = true
  s.win.document.emit('visibilitychange')
  s.advance(10000)
  s.task()
  s.frame()
  s.win.emit('pointerdown')
  assert.equal(s.storage.size, 0)
  assert.equal(s.frames.size, 0)
  assert.equal(s.kinds().includes('inventory-response-delayed'), false)
  s.dispose()
})

test('per-kind throttle and page-wide record cap bound rapid modal activity', () => {
  const s = setup()
  for (let i = 0; i < 50; i++) {
    s.open()
    s.win.emit('pointerdown')
    s.frame()
    s.win.activeModalStack = []
    s.poll()
  }
  assert.equal(s.records.length, 3)
  for (let i = 0; i < 50; i++) {
    s.advance(1001)
    s.open()
    s.win.emit('pointerdown')
    s.frame()
    s.win.activeModalStack = []
    s.poll()
  }
  assert.equal(s.records.length, 12)
  assert.equal(s.storage.size, 0)
  s.dispose()
})

test('storage denial and reporter exceptions do not affect native interaction', () => {
  const s = setup({ storageDenied: true })
  s.win.logixyReportClientIssue = () => { throw Error('report failed') }
  s.open()
  assert.doesNotThrow(() => s.win.emit('pointerdown'))
  assert.doesNotThrow(() => s.frame())
  s.dispose()
})

test('dispose removes all listeners, interval, probes and marker; stale callbacks are inert', () => {
  const s = setup()
  s.open()
  s.win.emit('pointerdown')
  const task = [...s.timers.values()][0]
  const frame = [...s.frames.values()][0]
  const poll = [...s.intervals.values()][0]
  const count = s.records.length
  s.dispose()
  s.dispose()
  task()
  frame()
  poll()
  assert.equal(s.records.length, count)
  assert.equal(s.win.count(), 0)
  assert.equal(s.win.document.count(), 0)
  assert.equal(s.intervals.size + s.timers.size + s.frames.size, 0)
  assert.equal(s.storage.size, 0)
})
