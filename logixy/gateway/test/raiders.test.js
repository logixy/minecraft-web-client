'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const vm = require('node:vm')
const patch = path.resolve(__dirname, '../../deploy/patch-client-raiders.py')
const source = execFileSync('python3', ['-c',
  'import runpy,sys; print(runpy.run_path(sys.argv[1])["WEAPONS"])', patch], { encoding: 'utf8' })

test('raiders keep drawing across unrelated metadata and release only after the server clears charge', () => {
  let now = 0
  const { flags, frame } = vm.runInNewContext(source + ';({flags:logixyWeaponFlags,frame:logixyWeaponFrame})',
    { performance: { now: () => now } })
  for (const [realName, key] of [['pillager', 17], ['piglin', 18]]) {
    const stages = []
    const holder = { parent: {}, position: { set () {} }, rotation: { set () {} } }
    const weapon = { cross: true, holder, side: 1, arms: [], select: stage => stages.push(stage) }
    const root = { realName, userData: { logixyWeapon: weapon } }
    flags(root, { metadata: { [key]: true } })
    frame(root)
    now += 800
    flags(root, { metadata: { 0: 0 } })
    frame(root)
    now += 400
    frame(root)
    flags(root, { metadata: { [key]: false } })
    weapon.loaded = true
    frame(root)
    weapon.loaded = false
    frame(root)
    assert.deepEqual(stages, [1, 2, 3, 4, 0])
  }
})
