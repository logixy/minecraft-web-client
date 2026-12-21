'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const vm = require('node:vm')
const patch = path.resolve(__dirname, '../../deploy/patch-client-sounds.py')
const code = execFileSync('python3', ['-c', 'import runpy,sys; print(runpy.run_path(sys.argv[1])["LOADER"])', patch])
const load = vm.runInNewContext(code + ';logixyEffect')
const base = 'https://raw.githubusercontent.com/dimaka-love/temp-mc-sounds/sounds/sounds/minecraft/sounds/'

test('overlapping splashes reuse one complete buffer with soft edges after MP3 padding', async () => {
  const owner = {}
  const channels = [new Float32Array(48000), new Float32Array(48000)]
  channels.forEach(c => c.fill(.5, 720))
  const buffer = { sampleRate: 48000, numberOfChannels: 2, getChannelData: i => channels[i] }
  let requests = 0
  const loader = { async loadAsync () { requests++; return buffer } }
  const splash = () => load(owner, loader, base + 'liquid/splash2.mp3')
  await Promise.all([splash(), splash()])
  assert.equal(await splash(), buffer)
  assert.equal(requests, 1)
  for (const pcm of channels) {
    assert.equal(pcm.length, 48000)
    assert.equal(pcm[720], 0)
    assert.ok(pcm[800] > 0 && pcm[800] < .1)
    assert.equal(pcm[1200], .5)
    assert.equal(pcm.at(-1), 0)
  }
})

test('failed loads retry and custom resources bypass processing', async () => {
  const owner = {}
  const url = base + 'entity/bobber/castfast.mp3'
  const loader = { async loadAsync () { throw Error('offline') } }
  await assert.rejects(load(owner, loader, url), /offline/)
  const buffer = { numberOfChannels: 0 }
  loader.loadAsync = async () => buffer
  assert.equal(await load(owner, loader, url), buffer)
  loader.loadAsync = async name => name
  assert.equal(await load(owner, loader, 'pack/random/splash.mp3'), 'pack/random/splash.mp3')
})
