'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const vm = require('node:vm')
const patch = path.resolve(__dirname, '../../deploy/patch-client-aim.py')
const code = execFileSync('python3', ['-c',
  'import runpy,sys;p=runpy.run_path(sys.argv[1]);print(p["TURN"]+p["AIM"])', patch], { encoding: 'utf8' })

test('local boat interpolates across yaw wrap, preserving free look and dismount', () => {
  let now = 0
  const { turn, camera } = vm.runInNewContext(code +
    ';({turn:logixyBoatTurn,camera:logixyBoatCamera})', { performance: { now: () => now } })
  const world = {}
  const hints = { passengerLayout: 'boat', localVehicle: false }
  const boat = { userData: { renderHints: hints }, rotation: {}, parent: {} }
  assert.equal(turn(world, boat, 0), false)
  hints.localVehicle = true
  turn(world, boat, Math.PI * 2 - .1)
  turn(world, boat, .1)
  now = 25
  turn(world, boat, .1)
  assert.ok(Math.abs(camera(world, .6) - .5) < 1e-8)
  assert.ok(Math.abs(boat.rotation.y - Math.PI * 2) < 1e-8)
  now = 50
  assert.equal(camera(world, .7), .7)
  turn(world, boat, .3)
  hints.localVehicle = false
  assert.equal(camera(world, 1), 1)
  assert.equal(world.logixyBoatTurn, null)
})

test('skeleton draw survives metadata refresh, resets on cancellation and ignores melee mobs', () => {
  let now = 30
  const update = vm.runInNewContext(code + ';logixyAimState', { performance: { now: () => now } })
  const root = { realName: 'skeleton', userData: {} }
  update(root, { metadata: { 8: 1 } })
  now = 600
  update(root, { metadata: { 8: 1, 15: 4 } })
  assert.equal(root.userData.logixyAim.start, 30)
  update(root, { metadata: { 8: 0, 15: 4 } })
  assert.equal(root.userData.logixyAim.start, null)
  const zombie = { realName: 'zombie', userData: {} }
  update(zombie, { metadata: { 8: 1 } })
  assert.equal(zombie.userData.logixyAim, undefined)
})
