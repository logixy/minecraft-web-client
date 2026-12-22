'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const vm = require('node:vm')
const registry = require('minecraft-data')('26.1')
const patch = path.resolve(__dirname, '../../deploy/patch-client-doors.py')
const doors = execFileSync('python3', ['-c',
  'import runpy,sys;print(runpy.run_path(sys.argv[1])["DOORS"])', patch], { encoding: 'utf8' })

function fixture (name) {
  let expire, column = {}
  const { logixyDoor } = vm.runInNewContext('({' + doors + '})', {
    setTimeout (fn) { expire = fn }, clearTimeout () {}
  })
  const type = registry.blocksByName[name]
  const pos = y => ({ y, offset: (_, dy) => pos(y + dy), toString: () => String(y) })
  const blocks = ['lower', 'upper'].map((half, y) => ({
    name, position: pos(y), stateId: type.defaultState - 8 * y,
    getProperties: () => ({ half, open: false, facing: 'north', hinge: 'left' })
  }))
  const bot = {
    version: '26.1', registry, game: { gameMode: 'survival' }, getControlState: () => false,
    blockAt: p => blocks[p.y],
    world: { getColumnAt: () => column, setBlockStateId (p, state) { blocks[p.y].stateId = state } }
  }
  return { predict: () => logixyDoor(bot, blocks[1]), states: () => blocks.map(b => b.stateId),
    expire: () => expire(), replaceChunk: () => { column = {} } }
}

test('predict both halves, restore silent denials, never roll back into a new chunk', () => {
  const d = fixture('oak_door')
  const closed = d.states()
  d.predict()
  assert.deepEqual(d.states(), [5664, 5656])
  d.expire()
  assert.deepEqual(d.states(), closed)
  d.predict()
  d.replaceChunk()
  d.expire()
  assert.deepEqual(d.states(), [5664, 5656])
})

test('iron doors remain server-controlled', () => {
  const d = fixture('iron_door')
  const closed = d.states()
  d.predict()
  assert.deepEqual(d.states(), closed)
})
