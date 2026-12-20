'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { inventoryModal, installFocus } = require('../../site/logixy-ui')

class Events {
  constructor () { this.listeners = new Map() }
  addEventListener (type, fn, capture = false) {
    const listeners = this.listeners.get(type) || []
    listeners.push({ fn, capture: capture === true })
    this.listeners.set(type, listeners)
  }
  removeEventListener (type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter(entry => entry.fn !== fn))
  }
  emit (type, values = {}) {
    const event = {
      code: 'Escape', isTrusted: true, repeat: false, defaultPrevented: false,
      stopPropagation () { this.stopped = true },
      stopImmediatePropagation () { this.immediate = true; this.stopped = true },
      preventDefault () { this.defaultPrevented = true },
      ...values
    }
    const listeners = [...(this.listeners.get(type) || [])].sort((a, b) => Number(b.capture) - Number(a.capture))
    for (const { fn } of listeners) {
      fn(event)
      if (event.immediate) break
    }
    return event
  }
  count () { return [...this.listeners.values()].reduce((sum, entries) => sum + entries.length, 0) }
}

function setup (options = {}) {
  const win = new Events()
  const document = new Events()
  const timers = new Map()
  const microtasks = []
  const buttons = []
  let timerId = 0
  let requests = 0
  let closures = 0
  let interactions = 0
  const canvas = {
    attributes: new Set(),
    hasAttribute (name) { return this.attributes.has(name) },
    focus (options) { this.focusOptions = options },
    requestPointerLock () {
      requests++
      if (options.lock) return options.lock({ win, document, canvas })
      document.pointerLockElement = canvas
      document.emit('pointerlockchange')
    }
  }
  document.pointerLockElement = null
  document.querySelector = selector => selector === 'canvas' ? canvas : null
  document.createElement = () => {
    const element = new Events()
    element.style = {}
    element.remove = () => {
      const index = buttons.indexOf(element)
      if (index !== -1) buttons.splice(index, 1)
    }
    return element
  }
  document.body = { appendChild: element => buttons.push(element) }
  win.document = document
  win.activeModalStack = options.stack || [{ reactType: 'player_win:inventory' }]
  win.miscUiState = { gameLoaded: true }
  win.appViewer = {
    rendererState: { preventEscapeMenu: options.saved ?? false },
    backend: { renderer: { domElement: canvas }, onPageInteraction: () => { interactions++ } }
  }
  win.setTimeout = fn => { const id = timerId++; timers.set(id, fn); return id }
  win.clearTimeout = id => timers.delete(id)
  win.queueMicrotask = fn => microtasks.push(fn)
  // Model the public native handlers: synchronous modal close and media interaction;
  // an unlocked, empty modal stack opens pause unless the renderer guard is set.
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && !win.activeModalStack.length &&
        win.miscUiState.gameLoaded && !win.appViewer.rendererState.preventEscapeMenu) {
      win.activeModalStack.push({ reactType: 'pause-screen' })
    }
  })
  win.addEventListener('keydown', event => {
    if (event.code !== 'Escape') return
    if (win.activeModalStack.length) {
      if (event.ctrlKey || event.metaKey) win.activeModalStack.length = 0
      else win.activeModalStack.pop()
      closures++
      if (!win.activeModalStack.length) win.appViewer.backend.onPageInteraction()
    } else {
      win.appViewer.backend.onPageInteraction()
      document.pointerLockElement = null
      document.emit('pointerlockchange')
    }
  })
  const teardown = installFocus(win)
  return {
    win, document, canvas, buttons, timers, teardown,
    get requests () { return requests },
    get closures () { return closures },
    get interactions () { return interactions },
    down: values => win.emit('keydown', values),
    up: () => win.emit('keyup'),
    flush () { while (microtasks.length) microtasks.shift()() },
    expire () {
      const callbacks = [...timers.values()]
      timers.clear()
      for (const fn of callbacks) fn()
    }
  }
}

test('inventory detection only recognizes a player window at the top', () => {
  for (const stack of [undefined, [], [null], [{}], [{ reactType: 'pause-screen' }],
    [{ reactType: 'player_win:inventory' }, { reactType: 'settings' }]]) {
    assert.equal(inventoryModal(stack), false)
  }
  assert.equal(inventoryModal([{ reactType: 'player_win:chest' }]), true)
})

test('Escape lets native close once, preserves browser default, then requests focus and lock once', () => {
  const s = setup()
  const event = s.down()
  assert.equal(event.defaultPrevented, false)
  assert.equal(event.immediate, undefined)
  assert.equal(s.closures, 1)
  assert.equal(s.interactions, 1)
  assert.equal(s.requests, 0)
  assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, true)
  s.document.emit('pointerlockchange')
  assert.equal(s.win.activeModalStack.length, 0)
  s.flush()
  assert.equal(s.requests, 1)
  assert.deepEqual(s.canvas.focusOptions, { preventScroll: true })
  assert.equal(s.canvas.tabIndex, -1)
  s.teardown()
})

test('held Escape repeats never close another layer or open pause, even after guard expires', () => {
  const s = setup({ stack: [{ reactType: 'player_win:chest' }, { reactType: 'player_win:inventory' }] })
  s.down()
  assert.equal(s.down({ repeat: true }).immediate, true)
  s.flush()
  assert.equal(s.requests, 0)
  s.expire()
  assert.equal(s.down({ repeat: true }).defaultPrevented, false)
  assert.equal(s.closures, 1)
  assert.equal(s.win.activeModalStack.length, 1)
  s.up()
  s.down()
  s.flush()
  assert.equal(s.closures, 2)
  assert.equal(s.requests, 1)
  s.teardown()
})

test('a fresh gameplay Escape restores the guard immediately and opens native pause', () => {
  const s = setup()
  s.down()
  s.flush()
  s.up()
  const event = s.down()
  assert.equal(event.defaultPrevented, false)
  assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, false)
  assert.deepEqual(s.win.activeModalStack, [{ reactType: 'pause-screen' }])
  s.flush()
  assert.equal(s.requests, 1)
  assert.equal(s.timers.size, 0)
  s.teardown()
})

test('normal Escape without inventory and Escape over non-inventory UI remain native', () => {
  for (const stack of [[], [{ reactType: 'settings' }]]) {
    const s = setup({ stack })
    assert.equal(s.down().immediate, undefined)
    s.flush()
    assert.equal(s.requests, 0)
    assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, false)
    assert.equal(s.timers.size, 0)
    s.teardown()
  }
})

test('synthetic inventory Escape does not arm focus and unrelated keys are ignored', () => {
  const s = setup()
  s.down({ code: 'KeyE' })
  assert.equal(s.closures, 0)
  s.down({ isTrusted: false })
  s.flush()
  assert.equal(s.requests, 0)
  assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, false)
  s.teardown()
})

test('rapid layered Escape cancels stale callbacks and only locks after the final layer closes', () => {
  const s = setup({ stack: [{ reactType: 'player_win:chest' }, { reactType: 'player_win:inventory' }] })
  s.down()
  s.up()
  s.down()
  s.flush()
  assert.equal(s.requests, 1)
  assert.equal(s.closures, 2)
  assert.equal(s.timers.size, 1)
  s.expire()
  assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, false)
  s.teardown()
})

test('Ctrl+Escape allows native close-all behavior, not duplicate manual closures', () => {
  const s = setup({ stack: [{ reactType: 'settings' }, { reactType: 'player_win:inventory' }] })
  s.down({ ctrlKey: true })
  s.flush()
  assert.equal(s.closures, 1)
  assert.equal(s.requests, 1)
  s.teardown()
})

test('guard restores the original value and renderer object, including timer id zero', () => {
  for (const saved of [false, true]) {
    const s = setup({ saved })
    const original = s.win.appViewer.rendererState
    s.down()
    s.win.appViewer.rendererState = { preventEscapeMenu: 'replacement' }
    s.expire()
    assert.equal(original.preventEscapeMenu, saved)
    assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, 'replacement')
    s.flush()
    assert.equal(s.requests, 0)
    s.teardown()
  }
})

test('a new renderer during layered Escape cannot leave either guard stuck', () => {
  const s = setup({ stack: [{ reactType: 'player_win:chest' }, { reactType: 'player_win:inventory' }] })
  const original = s.win.appViewer.rendererState
  s.down()
  s.up()
  const replacement = { preventEscapeMenu: false }
  s.win.appViewer.rendererState = replacement
  s.down()
  assert.equal(original.preventEscapeMenu, false)
  assert.equal(replacement.preventEscapeMenu, true)
  s.expire()
  assert.equal(replacement.preventEscapeMenu, false)
  s.teardown()
})

test('new modal or existing pointer lock prevents the queued request', () => {
  for (const modal of [false, true]) {
    const s = setup()
    s.down()
    if (modal) s.win.activeModalStack.push({ reactType: 'settings' })
    else s.document.pointerLockElement = s.canvas
    s.flush()
    assert.equal(s.requests, 0)
    assert.equal(s.buttons.length, 0)
    s.teardown()
  }
})

test('canvas fallbacks preserve existing tabindex and focus failures offer a hint', () => {
  for (const world of [false, true]) {
    const s = setup()
    delete s.win.appViewer.backend.renderer
    if (world) s.win.world = { renderer: { domElement: s.canvas } }
    s.canvas.attributes.add('tabindex')
    s.canvas.tabIndex = 7
    s.down()
    s.flush()
    assert.equal(s.requests, 1)
    assert.equal(s.canvas.tabIndex, 7)
    s.teardown()
  }
  const s = setup()
  s.canvas.focus = () => { throw new Error('Detached') }
  s.down()
  s.flush()
  assert.equal(s.requests, 0)
  assert.equal(s.buttons.length, 1)
  s.teardown()
})

test('missing renderer state leaves native Escape handling alone', () => {
  const s = setup()
  delete s.win.appViewer.rendererState
  s.down()
  s.flush()
  assert.equal(s.closures, 1)
  assert.equal(s.requests, 0)
  assert.equal(s.timers.size, 0)
  s.teardown()
})

test('promise lock denial offers a trusted-click-only fallback with no automatic retries', async () => {
  const s = setup({ lock: () => Promise.reject(new Error('Denied')) })
  s.down()
  s.flush()
  await Promise.resolve()
  assert.equal(s.buttons.length, 1)
  s.expire()
  s.flush()
  assert.equal(s.requests, 1)
  const button = s.buttons[0]
  assert.equal(button.emit('mousedown').stopped, true)
  button.emit('click', { isTrusted: false })
  assert.equal(s.requests, 1)
  assert.equal(s.buttons.length, 1)
  button.emit('click')
  await Promise.resolve()
  assert.equal(s.requests, 2)
  assert.equal(s.buttons.length, 1)
  s.teardown()
})

test('legacy void API reports pointerlockerror without retrying', () => {
  const s = setup({ lock: () => undefined })
  s.down()
  s.flush()
  assert.equal(s.buttons.length, 0)
  s.document.emit('pointerlockerror')
  assert.equal(s.buttons.length, 1)
  s.document.emit('pointerlockerror')
  assert.equal(s.requests, 1)
  s.document.pointerLockElement = s.canvas
  s.document.emit('pointerlockchange')
  assert.equal(s.buttons.length, 0)
  s.teardown()
})

test('synchronous errors and missing pointer-lock support offer the click fallback', () => {
  for (const missing of [false, true]) {
    const s = setup({ lock: () => { throw new Error('Denied') } })
    if (missing) delete s.canvas.requestPointerLock
    s.down()
    s.flush()
    assert.equal(s.buttons.length, 1)
    assert.equal(s.requests, missing ? 0 : 1)
    s.teardown()
  }
})

test('late promise failures cannot recreate hints after a fresh Escape or teardown', async () => {
  for (const teardown of [false, true]) {
    let reject
    const s = setup({ lock: () => new Promise((resolve, fail) => { reject = fail }) })
    s.down()
    s.flush()
    if (teardown) s.teardown()
    else { s.up(); s.down() }
    reject(new Error('Late denial'))
    await Promise.resolve()
    assert.equal(s.buttons.length, 0)
    assert.equal(s.requests, 1)
    s.teardown()
  }
})

test('a duplicate promise rejection from an earlier attempt cannot fail the click retry', async () => {
  let reject
  const s = setup({ lock: () => new Promise((resolve, fail) => { reject ||= fail }) })
  s.down()
  s.flush()
  s.document.emit('pointerlockerror')
  s.buttons[0].emit('click')
  reject(new Error('Duplicate notification'))
  await Promise.resolve()
  assert.equal(s.buttons.length, 0)
  assert.equal(s.requests, 2)
  s.document.emit('pointerlockerror')
  assert.equal(s.buttons.length, 1)
  s.teardown()
})

test('blur restores state, clears held Escape and cancels queued focus work', () => {
  const s = setup()
  s.down()
  s.win.emit('blur')
  s.flush()
  assert.equal(s.requests, 0)
  assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, false)
  assert.equal(s.timers.size, 0)
  s.down({ repeat: true })
  assert.deepEqual(s.win.activeModalStack, [{ reactType: 'pause-screen' }])
  s.teardown()
})

test('teardown removes all added listeners, guard, hints, timers and pending work', () => {
  const s = setup({ lock: () => { throw new Error('Denied') } })
  s.down()
  s.flush()
  const oldButton = s.buttons[0]
  assert.equal(s.buttons.length, 1)
  s.teardown()
  s.teardown()
  oldButton.emit('click')
  s.document.emit('pointerlockerror')
  assert.equal(s.requests, 1)
  assert.equal(s.buttons.length, 0)
  assert.equal(s.timers.size, 0)
  assert.equal(s.win.appViewer.rendererState.preventEscapeMenu, false)
  assert.equal(s.win.count(), 1)
  assert.equal(s.document.count(), 1)
  const queued = setup()
  queued.down()
  queued.teardown()
  queued.flush()
  assert.equal(queued.requests, 0)
})
