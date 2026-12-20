'use strict'
// Adapt the existing sound assets using the exact registry IDs from the pinned protocol data.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const requireGateway = createRequire(path.resolve(__dirname, '../gateway/package.json'))
const minecraftData = requireGateway('minecraft-data')
const directory = path.resolve(process.argv[2])
const file = path.join(directory, 'sounds.js')
const marker = '\n// BEGIN LOGIXY 26.1 SOUND MAP\n'
const original = fs.readFileSync(file, 'utf8').split(marker)[0]
const context = { window: {} }
vm.runInNewContext(original, context)
const maps = context.window.allSoundsMap
const byName = new Map()
for (const [version, entries] of Object.entries(maps)) {
  if (version === '26.1') continue
  for (const [key, value] of Object.entries(entries)) byName.set(key.split(';')[1], value)
}
// The web client's handler subtracts 1 from modern wire sound IDs.
// Verify the same convention against the unmodified 1.21.4 table before generating anything.
const old = minecraftData('1.21.4')
let checked = 0
for (const key of Object.keys(maps['1.21.4'])) {
  const [id, name] = key.split(';')
  if (old.soundsByName[name]) {
    assert.equal(Number(id), old.soundsByName[name].id - 1)
    checked++
  }
}
assert.ok(checked > 1500)
const current = minecraftData('26.1')
const entries = {}
for (const sound of current.soundsArray) {
  if (byName.has(sound.name)) entries[(sound.id - 1) + ';' + sound.name] = byName.get(sound.name)
}
assert.ok(Object.keys(entries).length > 1500)
for (const name of ['block.grass.step', 'block.stone.break', 'entity.player.hurt', 'ui.button.click', 'music.game']) {
  const sound = current.soundsByName[name]
  assert.ok(sound && entries[(sound.id - 1) + ';' + name], 'Missing common sound: ' + name)
}
fs.writeFileSync(file, original + marker + 'window.allSoundsMap["26.1"] = ' + JSON.stringify(entries) + ';\n')
console.log(`26.1 sound table: ${Object.keys(entries).length}/${current.soundsArray.length} events, exact registry IDs; ${checked} old-map checks passed`)
