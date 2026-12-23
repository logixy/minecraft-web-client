'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const vm = require('node:vm')
const patch = path.resolve(__dirname, '../../deploy/patch-client-ammo.py')
const guard = execFileSync('python3', ['-c',
  'import runpy,sys;print(runpy.run_path(sys.argv[1])["GUARD"])', patch], { encoding: 'utf8' })
const canUse = vm.runInNewContext(`(function (m) { ${guard} return true })`)

test('close bow targets do not swallow trades, riding or main-hand use', () => {
  const target = execFileSync('python3', ['-c',
    'import runpy,sys;print(runpy.run_path(sys.argv[1])["TARGET"])', patch], { encoding: 'utf8' })
  const mouse = vm.runInNewContext(`({${target}})`, { et: { isItemActivatable: () => true } })
  const bow = { name: 'bow' }
  const slots = []
  mouse.bot = { version: '26.1', heldItem: bow, inventory: { slots }, registry: { entitiesByName: {} } }
  const draws = []
  mouse.startUsingItem = (item, offhand) => draws.push([item, offhand])
  const pig = { name: 'pig', type: 'animal' }
  assert.equal(mouse.bowAtEntity({ name: 'villager', type: 'passive' }), false)
  assert.equal(mouse.bowAtEntity({ ...pig, equipment: { 7: { name: 'saddle' } } }), false)
  assert.equal(mouse.bowAtEntity(pig), true)
  slots[45] = bow
  mouse.bot.heldItem = { name: 'shield' }
  assert.equal(mouse.bowAtEntity(pig), false)
  mouse.bot.heldItem = { name: 'arrow' }
  assert.equal(mouse.bowAtEntity({ name: 'zombie', type: 'hostile' }), true)
  assert.deepEqual(draws, [[bow, false], [bow, true]])
})

test('a bow needs a live arrow stack, including the offhand and last inventory slots', () => {
  const slots = []
  const bot = { version: '26.1', inventory: { slots }, game: { gameMode: 'survival' } }
  const use = (name = 'bow') => !!canUse.call({ bot }, { name })
  slots[1] = { name: 'arrow', count: 1 } // crafting grid
  slots[10] = { name: 'firework_rocket', count: 3 }
  assert.equal(use(), false)
  for (const [slot, name] of [[9, 'tipped_arrow'], [44, 'arrow'], [45, 'spectral_arrow']]) {
    slots[slot] = { name, count: 1 }
    assert.equal(use(), true)
    slots[slot].count = 0
    assert.equal(use(), false)
  }
  assert.equal(use('crossbow'), true)
  bot.game.gameMode = 'creative'
  assert.equal(use(), true)
})
