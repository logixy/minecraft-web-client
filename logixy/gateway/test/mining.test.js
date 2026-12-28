'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

const pinned = process.env.LOGIXY_INVENTORY_PINNED
test('upstream material correction gives 26.1 pickaxe speed independently from harvest tier', { skip: !pinned || !process.env.LOGIXY_CLIENT_UI_ORIGINAL }, () => {
  const m = require('minecraft-data')('26.1')
  const main = fs.readFileSync(process.env.LOGIXY_CLIENT_UI_ORIGINAL, 'utf8')
  const body = main.match(/var fixBlockMaterials=(function\(e\).*?)},\d+:function\(/)[1]
  const blocksArray = m.blocksArray.map(b => ({ ...b }))
  vm.runInNewContext('(' + body + ')', {})({ blocksArray })
  const corrected = new Map(blocksArray.map(b => [b.name, b]))
  const src = fs.readFileSync(pinned, 'utf8')
  const start = src.indexOf('canHarvest(m){return!this.harvestTools')
  const helpers = src.slice(src.lastIndexOf('function getEffectLevel(', start), src.lastIndexOf('return class Block{', start))
  const Block = vm.runInNewContext(helpers + '(class Block{' + src.slice(start, src.indexOf(';function parseValue', start)) + ')', { m })
  const time = (block, tool, lvl = 0) => Object.assign(new Block(), corrected.get(block))
    .digTime(m.itemsByName[tool]?.id, false, false, false, [{ name: 'efficiency', lvl }])
  for (const b of m.blocksArray.filter(b => b.material === 'incorrect_for_wooden_tool' && b.harvestTools)) {
    assert.ok(Object.keys(b.harvestTools).every(id => m.items[id].name.endsWith('_pickaxe')), b.name)
  }
  assert.equal(time('obsidian', 'diamond_pickaxe'), 9400)
  assert.equal(time('obsidian', 'netherite_pickaxe'), 8350)
  assert.equal(time('obsidian', 'diamond_pickaxe', 5), 2250)
  assert.equal(time('crying_obsidian', 'iron_pickaxe'), 41700)
  assert.equal(time('obsidian', 'wooden_axe'), 250000)
  assert.equal(time('stone', 'diamond_pickaxe'), 300)
})
