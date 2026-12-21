'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const vm = require('node:vm')
const patch = path.resolve(__dirname, '../../deploy/patch-client-mounts.py')
const { DRIVER, SEAT } = JSON.parse(execFileSync('python3', ['-c',
  'import json,runpy,sys;p=runpy.run_path(sys.argv[1]);print(json.dumps({k:p[k] for k in ("DRIVER","SEAT")}))', patch]))

test('only the saddled pig driver with either hand holding a carrot rod supplies movement', () => {
  const m = { entity: {}, inventory: { slots: [] } }
  const drive = vm.runInNewContext(DRIVER + ';logixyPigDriver', { m })
  const pig = { name: 'pig', passengers: [m.entity], equipment: [] }
  const rod = { name: 'carrot_on_a_stick' }
  m.heldItem = rod
  assert.equal(drive(pig), false)
  pig.equipment[7] = { name: 'saddle' }
  assert.equal(drive(pig), true)
  m.heldItem = { name: 'fishing_rod' }
  assert.equal(drive(pig), false)
  m.inventory.slots[45] = rod
  assert.equal(drive(pig), true)
  pig.passengers.unshift({})
  assert.equal(drive(pig), false)
})

test('minecart passenger follows the live seat while reach, walls and immunity still apply', () => {
  const mob = { name: 'cow', width: .9, height: 1.4, position: { x: 8 },
    vehicle: { name: 'minecart', position: { x: 2, offset (x, y) { return { x: this.x + x, y } } } } }
  const Q = { intersect ([[minX, minY, , , maxY]], seat) {
    if (seat.y + minY > 1.5 || seat.y + maxY < 1.5) return
    const distance = seat.x + minX
    return { pos: { minus: () => ({ dot: () => distance }), distanceTo: () => distance } }
  } }
  const target = vm.runInNewContext(`(artDistance=>{let art=null;for(const x of [mob]){${SEAT}}return art})`,
    { m: {}, C: {}, O: {}, Q, mob, ei: { isEntityAttackable: (_, e) => !e.immune } })
  assert.equal(target(3), mob)
  assert.equal(target(1), null)
  mob.vehicle.position.x = 5
  assert.equal(target(3), null)
  mob.vehicle.position.x = 2
  mob.immune = true
  assert.equal(target(3), null)
  assert.equal(mob.position.x, 8)
})
