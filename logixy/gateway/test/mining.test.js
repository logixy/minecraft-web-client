'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const pinned = process.env.LOGIXY_INVENTORY_PINNED
test('26.1 mining uses pickaxe speed independently from harvest tier', { skip: !pinned }, () => {
  const m = require('minecraft-data')('26.1')
  const helper = path.resolve(__dirname, '../../deploy/patch-client-movement.py')
  const [before, after] = JSON.parse(execFileSync('python3', ['-c',
    'import runpy,json,sys; print(json.dumps(runpy.run_path(sys.argv[1])["MINING_TABLE"]))', helper]))
  const src = fs.readFileSync(pinned, 'utf8').replace(before, () => after)
  const start = src.indexOf('canHarvest(m){return!this.harvestTools')
  const helpers = src.slice(src.lastIndexOf('function getEffectLevel(', start), src.lastIndexOf('return class Block{', start))
  const Block = vm.runInNewContext(helpers + '(class Block{' + src.slice(start, src.indexOf(';function parseValue', start)) + ')', { m })
  const time = (block, tool, lvl = 0) => Object.assign(new Block(), m.blocksByName[block])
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
