'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { readFileSync } = require('node:fs')
const vm = require('node:vm')
const { attach, install } = require('../../site/logixy-block-sounds')

function setup() {
  const bot = new EventEmitter()
  bot.version = '26.1'
  bot.game = { gameMode: 'survival' }
  bot._client = new EventEmitter()
  bot._client.write = () => assert.fail('audio must not write packets')
  bot._updateBlockState = () => assert.fail('audio must not change block prediction')
  let time = 1000, sequence = 0
  const timers = new Map(), intervals = new Map(), requests = [], played = []
  const win = {
    bot, options: { volume: 60, mutedSounds: [], remoteSoundsLoadTimeout: 500 },
    soundMap: {
      getBreakSound(name) { return name === 'oak_log' ? 'block.wood.break' : 'block.stone.break' },
      getSoundUrl(name, volume) {
        requests.push({ name, volume })
        return Promise.resolve({ url: 'test:' + name, volume: volume * 0.8, attenuationDistance: 16 })
      }
    },
    loadSound() { return Promise.resolve() },
    playSound(url, volume) { played.push({ url, volume }) },
    setTimeout(fn, delay) { const id = ++sequence; timers.set(id, { fn, at: time + delay }); return id },
    clearTimeout(id) { timers.delete(id) },
    setInterval(fn) { const id = ++sequence; intervals.set(id, fn); return id },
    clearInterval(id) { intervals.delete(id) },
    addEventListener() {}, removeEventListener() {}
  }
  const timing = { now: () => time, setTimeout: win.setTimeout, clearTimeout: win.clearTimeout }
  const tick = async (ms = 80) => {
    time += ms
    for (const [id, task] of timers) {
      if (task.at <= time) { timers.delete(id); task.fn() }
    }
    for (let i = 0; i < 16; i++) await Promise.resolve()
  }
  const block = { name: 'stone', type: 1, position: { x: 10, y: 64, z: -5 } }
  const air = { name: 'air', type: 0, position: { ...block.position } }
  const hook = attach(win, bot, timing)
  return { win, bot, hook, block, air, requests, played, tick, intervals }
}

test('predicted placement waits for confirmation and repeated server echoes play once', async () => {
  const s = setup(), pos = s.block.position
  const base = { position: { ...pos, y: pos.y - 1 } }
  s.bot.registry = { blocksByName: { stone: {} } }
  s.bot.heldItem = { name: 'stone' }
  s.win.soundMap.getBlockSound = (name, action) => `block.${name}.${action}`
  s.bot.emit('blockUpdate', s.air, s.block)
  s.bot.emit('mouseBlockPlaced', base, { x: 0, y: 1, z: 0 })
  s.bot._client.emit('writePacket', 'block_place', { location: base.position, direction: 1, hand: 0 })
  await s.tick()
  assert.equal(s.played.length, 0)
  for (let i = 0; i < 3; i++) s.bot.emit('blockUpdate', s.block, s.block)
  await s.tick()
  assert.deepEqual(s.requests, [{ name: 'block.stone.place', volume: 1 }])
})

test('offhand uses the placed material; denied, unrelated and server-sounded placements stay silent', async () => {
  const s = setup(), packet = { location: { ...s.block.position, x: 9 }, direction: 5, hand: 1 }
  const wood = { ...s.block, name: 'oak_slab' }
  s.bot.registry = { blocksByName: { oak_slab: { material: 'mineable/axe' } } }
  s.bot.inventory = { slots: { 45: wood } }
  s.win.soundMap.getBlockSound = (name, action, fallback) => fallback
  s.bot._client.emit('writePacket', 'block_place', packet)
  s.bot.emit('blockUpdate', wood, s.air)
  s.bot.emit('blockUpdate', s.air, s.block)
  await s.tick(2100)
  s.bot.emit('blockUpdate', s.air, wood)
  await s.tick()
  assert.equal(s.played.length, 0)
  s.bot._client.emit('writePacket', 'block_place', packet)
  s.bot.emit('blockUpdate', s.air, wood)
  await s.tick()
  assert.equal(s.played[0].url, 'test:block.wood.place')
  s.bot._client.emit('writePacket', 'block_place', packet)
  s.bot.emit('blockUpdate', s.air, wood)
  await s.win.soundMap.getSoundUrl('block.wood.place', 1)
  await s.tick()
  assert.equal(s.played.length, 1)
})

test('only local item pickup plays pop; server audio wins and orbs are excluded', async () => {
  const s=setup(), player=s.bot.entity={id:1,position:s.block.position}, item={name:'item'}
  s.bot.emit('playerCollect',{...player,id:2},item)
  s.bot.emit('playerCollect',player,{name:'experience_orb'})
  s.bot.emit('playerCollect',player,item)
  await s.tick()
  assert.deepEqual(s.requests,[{name:'entity.item.pickup',volume:0.25}])
  s.bot.emit('playerCollect',player,item)
  await s.win.soundMap.getSoundUrl('entity.item.pickup',0.25)
  await s.tick()
  assert.equal(s.played.length,1)
})

test('Q and inventory throws require one nearby server item per request', async () => {
  const s=setup(), item={name:'item',position:s.block.position}
  s.bot.entity={id:1,position:s.block.position}
  s.bot.heldItem={name:'bread'}
  s.bot.inventory={selectedItem:null} // native prediction already removed the cursor stack
  const spawn=()=>s.bot.emit('entitySpawn',item)
  spawn()
  for (const [name,data] of [['block_dig',{status:4}],['block_dig',{status:3}],
    ['window_click',{mode:4,slot:36}],['window_click',{mode:0,slot:-999,mouseButton:0}]]) {
    s.bot._client.emit('writePacket',name,data)
    s.bot.emit('entitySpawn',{...item,position:{x:200,y:64,z:0}})
    await s.tick()
    assert.equal(s.played.length,0)
    spawn();spawn()
    await s.tick()
    assert.equal(s.played.pop().url,'test:item.bundle.drop_contents')
  }
  s.bot._client.emit('writePacket','block_dig',{status:4})
  await s.tick(2100)
  spawn()
  await s.tick()
  assert.equal(s.played.length,0)
})

test('one sound per manual door toggle, including upper half and material variants', async () => {
  const s=setup()
  for (const [name,material] of [['oak_door','wooden_door'],['waxed_oxidized_copper_door','copper_door'],
    ['warped_door','nether_wood_door'],['bamboo_trapdoor','bamboo_wood_trapdoor'],['oak_fence_gate','fence_gate']]) {
    const block=(open,y)=>({name,position:{x:1,y,z:2},getProperties:()=>({open,powered:false})})
    for (const open of [true,false]) {
      s.bot._client.emit('writePacket','block_place',{location:block(!open,65).position})
      for (const y of [64,65,65]) s.bot.emit('blockUpdate',block(!open,y),block(open,y))
      await s.tick()
      assert.equal(s.played.pop().url,`test:block.${material}.${open?'open':'close'}`)
      assert.equal(s.played.length,0)
    }
  }
})

test('no local door sound for rejected clicks, unrelated changes or native playback', async () => {
  const s=setup(), position=s.block.position
  const door=open=>({name:'oak_door',position,getProperties:()=>({open})})
  const click=()=>s.bot._client.emit('writePacket','block_place',{location:position})
  s.bot.emit('blockUpdate',door(false),door(true))
  click()
  s.bot.emit('blockUpdate',door(false),door(false))
  await s.tick(2200)
  s.bot.emit('blockUpdate',door(false),door(true))
  await s.tick()
  click()
  s.bot.emit('blockUpdate',door(true),door(false))
  await s.win.soundMap.getSoundUrl('block.wooden_door.close',1)
  await s.tick()
  assert.equal(s.played.length,0)
  s.hook.stop()
  assert.equal(s.bot._client.listenerCount('writePacket'),0)
})

test('real progress events play mapped hit sounds, rate limited and never break sounds', async () => {
  const s = setup()
  s.bot.emit('startDigging', s.block)
  s.bot.emit('blockBreakProgressStage', s.block, 0)
  await s.tick()
  assert.deepEqual(s.requests, [{ name: 'block.stone.hit', volume: 0.25 }])
  assert.deepEqual(s.played, [{ url: 'test:block.stone.hit', volume: 0.2 }])
  s.bot.emit('blockBreakProgressStage', s.block, 1)
  await s.tick()
  assert.equal(s.played.length, 1)
  await s.tick(120)
  s.bot.emit('blockBreakProgressStage', s.block, 3)
  await s.tick()
  assert.equal(s.played.length, 2)
})

test('successful completion uses the pre-break material, not the emitted air block', async () => {
  const s = setup()
  s.block.name = 'oak_log'
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  s.bot.emit('diggingCompleted', s.air)
  await s.tick()
  assert.deepEqual(s.requests, [{ name: 'block.wood.break', volume: 0.6 }])
  assert.equal(s.played.length, 1)
  assert.equal(s.played[0].volume, 0.48)
})

test('native completion requests suppress the fallback without changing their result or arguments', async () => {
  const s = setup()
  let nativeResult
  s.bot.on('diggingCompleted', () => { nativeResult = s.win.soundMap.getSoundUrl('block.stone.break', 0.6) })
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  assert.equal((await nativeResult).url, 'test:block.stone.break')
  await s.tick()
  assert.equal(s.requests.length, 1)
  assert.equal(s.played.length, 0)
})

test('native-first listener ordering also suppresses fallback completion', async () => {
  const s = setup()
  s.bot.prependListener('diggingCompleted', () => s.win.soundMap.getSoundUrl('block.stone.break', 0.6))
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  await s.tick()
  assert.equal(s.requests.length, 1)
  assert.equal(s.played.length, 0)
})

test('server requests within the coalescing window suppress equal local break/hit sounds', async () => {
  const s = setup()
  s.bot.emit('startDigging', s.block)
  s.bot.emit('blockBreakProgressStage', s.block, 1)
  await s.win.soundMap.getSoundUrl('block.stone.hit', 1)
  await s.tick()
  assert.equal(s.played.length, 0)
  s.bot.emit('diggingCompleted', s.air)
  await s.win.soundMap.getSoundUrl('block.stone.break', 1)
  await s.tick()
  assert.equal(s.played.length, 0)
})

test('aborts, wrong coordinates, null crack resets and untracked completions produce no sound', async () => {
  const s = setup()
  s.bot.emit('diggingCompleted', s.air)
  s.bot.emit('blockBreakProgressStage', s.block, 1)
  s.bot.emit('startDigging', s.block)
  s.bot.emit('blockBreakProgressStage', s.block, null)
  s.bot.emit('blockBreakProgressStage', { ...s.block, position: { x: 11, y: 64, z: -5 } }, 1)
  s.bot.emit('diggingCompleted', { ...s.air, position: { x: 11, y: 64, z: -5 } })
  await s.tick()
  assert.equal(s.requests.length, 0)
  s.bot.emit('blockBreakProgressStage', s.block, 2)
  s.bot.emit('diggingAborted', s.block)
  await s.tick()
  assert.equal(s.requests.length, 0)
})

test('muted sounds, zero volume and spectator mode remain silent', async () => {
  for (const mode of ['muted', 'zero', 'spectator']) {
    const s = setup()
    if (mode === 'muted') s.win.options.mutedSounds = ['block.stone.break']
    if (mode === 'zero') s.win.options.volume = 0
    if (mode === 'spectator') s.bot.game.gameMode = 'spectator'
    s.bot.emit('startDigging', s.block)
    s.bot.emit('diggingCompleted', s.air)
    await s.tick()
    assert.equal(s.requests.length, 0)
    assert.equal(s.played.length, 0)
  }
})

test('spatial playback keeps resource-pack gain, timeout and attenuation; no extra nonspatial sound', async () => {
  const s = setup()
  const spatial = []
  s.win.appViewer = { backend: { soundSystem: { playSound(...args) { spatial.push(args) } } } }
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  await s.tick()
  assert.deepEqual(spatial, [[s.block.position, 'test:block.stone.break', 0.48, 1, 500, 16]])
  assert.equal(s.played.length, 0)
})

test('death removes native dig listeners, then the audio hook restores only its own listeners', async () => {
  const s = setup()
  // Reproduce the pinned digging plugin, whose death listener runs before ours.
  s.bot.prependListener('death', () => {
    s.bot.removeAllListeners('diggingCompleted')
    s.bot.removeAllListeners('diggingAborted')
  })
  s.bot.emit('startDigging', s.block)
  s.bot.emit('death')
  s.hook.refresh()
  assert.equal(s.bot.listenerCount('diggingCompleted'), 1)
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  await s.tick()
  assert.equal(s.played.length, 1)
})

test('late assets cannot play after respawn, end, stop, or muting', async () => {
  for (const action of ['respawn', 'end', 'stop', 'mute']) {
    const s = setup()
    let resolve
    s.win.soundMap = { getBreakSound: () => 'block.stone.break',
      getSoundUrl: () => new Promise(done => { resolve = done }) }
    s.bot.emit('startDigging', s.block)
    s.bot.emit('diggingCompleted', s.air)
    await s.tick()
    if (action === 'stop') s.hook.stop()
    else if (action === 'mute') s.win.options.volume = 0
    else s.bot.emit(action)
    resolve({ url: 'test:late', volume: 0.6 })
    await s.tick()
    assert.equal(s.played.length, 0)
  }
})

test('cache-only window.playSound is called only after loadSound has decoded the URL', async () => {
  const s = setup()
  let decoded = false, finish
  const events = []
  s.win.loadSound = url => {
    events.push(['load', url])
    return new Promise(resolve => { finish = () => { decoded = true; resolve() } })
  }
  s.win.playSound = (url, volume) => {
    assert.equal(decoded, true)
    events.push(['play', url, volume])
  }
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  await s.tick()
  assert.deepEqual(events, [['load', 'test:block.stone.break']])
  finish()
  await s.tick(1)
  assert.deepEqual(events[1], ['play', 'test:block.stone.break', 0.48])
})

test('slow audio decoding is discarded after the existing client load timeout', async () => {
  const s = setup()
  let finish
  s.win.loadSound = () => new Promise(resolve => { finish = resolve })
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  await s.tick()
  await s.tick(501)
  finish()
  await s.tick(0)
  assert.equal(s.played.length, 0)
})

test('a native/server sound arriving during fallback decoding cancels that fallback', async () => {
  const s = setup()
  let finish
  s.win.loadSound = () => new Promise(resolve => { finish = resolve })
  s.bot.emit('startDigging', s.block)
  s.bot.emit('diggingCompleted', s.air)
  await s.tick()
  await s.win.soundMap.getSoundUrl('block.stone.break', 1)
  finish()
  await s.tick(0)
  assert.equal(s.played.length, 0)
})

test('missing/rejected hit assets are silent and never replaced with a completion sound', async () => {
  for (const result of [undefined, Promise.reject(new Error('blocked'))]) {
    const s = setup()
    s.win.soundMap = { getBreakSound: () => 'block.stone.break', getSoundUrl: () => result }
    s.bot.emit('startDigging', s.block)
    s.bot.emit('blockBreakProgressStage', s.block, 1)
    await s.tick()
    assert.equal(s.played.length, 0)
  }
})

test('installation is idempotent and follows bot replacement without retaining old bot listeners', async () => {
  const s = setup()
  s.hook.stop()
  const original = s.win.soundMap.getSoundUrl
  const installation = install(s.win)
  assert.equal(install(s.win), installation)
  assert.equal(s.intervals.size, 1)
  const old = s.bot
  const next = new EventEmitter()
  next.version = '26.1'
  s.win.bot = next
  for (const refresh of s.intervals.values()) refresh()
  assert.equal(old.listenerCount('startDigging'), 0)
  assert.equal(next.listenerCount('startDigging'), 1)
  installation.stop()
  assert.equal(next.listenerCount('startDigging'), 0)
  assert.equal(next.listenerCount('diggingCompleted'), 0)
  assert.equal(s.win.soundMap.getSoundUrl, original)
  assert.equal(s.intervals.size, 0)
})

test('bootstrap attaches when version negotiation fills in an already published bot', () => {
  const s = setup()
  s.hook.stop()
  delete s.bot.version
  const installation = install(s.win)
  assert.equal(s.bot.listenerCount('startDigging'), 0)
  s.bot.version = '26.1'
  for (const refresh of s.intervals.values()) refresh()
  assert.equal(s.bot.listenerCount('startDigging'), 1)
  installation.stop()
})

test('the standalone UMD browser script auto-installs once without a bundler', () => {
  const s = setup()
  s.hook.stop()
  const source = readFileSync(require.resolve('../../site/logixy-block-sounds'), 'utf8')
  vm.runInNewContext(source, { window: s.win })
  assert.equal(typeof s.win.LogixyBlockSounds.attach, 'function')
  assert.equal(s.bot.listenerCount('startDigging'), 1)
  const installed = s.win.LogixyBlockSounds.install(s.win)
  assert.equal(s.intervals.size, 1)
  installed.stop()
  assert.equal(s.bot.listenerCount('startDigging'), 0)
})
