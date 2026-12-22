'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const vm = require('node:vm')
const patch = path.resolve(__dirname, '../../deploy/patch-client-arrows.py')
const flight = execFileSync('python3', ['-c',
  'import runpy,sys;print(runpy.run_path(sys.argv[1])["FLIGHT"])', patch], { encoding: 'utf8' })

for (const name of ['arrow', 'spectral_arrow', 'tipped_arrow']) {
  test(`${name} crosses sparse launch updates and stops at the server impact`, () => {
    let now = 0
    const { update, frame } = vm.runInNewContext(flight +
      ';({update:logixyArrowUpdate,frame:logixyArrowFrame})', { performance: { now: () => now } })
    const vector = () => ({ set (x, y, z) { Object.assign(this, { x, y, z }) } })
    const root = { userData: {}, position: vector(), rotation: vector(),
      children: [{ name: 'mesh', position: vector() }] }
    const position = Object.freeze({ x: 1, y: 120, z: 15 })
    const zero = { x: 0, y: 0, z: 0 }
    assert.equal(update(root, { name: 'egg', position }), false)
    update(root, { name, position, velocity: { ...zero, z: -2 } })
    now = 30
    update(root, { name, position, velocity: zero })
    frame(root, root.userData.logixyArrow, 100)
    assert.ok(Math.abs(root.position.z - 11.02) < 1e-8)
    assert.ok(Math.abs(root.position.y - 119.95) < 1e-8)
    assert.equal(root.rotation.y, Math.PI / 2)
    now = 150
    update(root, { name, position: { ...position, z: 10 }, velocity: zero, metadata: { 10: true } })
    frame(root, root.userData.logixyArrow, 1000)
    assert.equal(root.position.z, 10)
    assert.equal(root.userData.logixyArrow.moving, false)
  })
}
