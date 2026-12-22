'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const mc=require('minecraft-protocol')
const data=require('minecraft-data')('26.1')
const events=require('../../site/logixy-world-events')
const writer=mc.createSerializer({isServer:true,state:'play',version:'26.1'})
const reader=mc.createDeserializer({isServer:false,state:'play',version:'26.1'})
function fixture() {
  const bot=Object.assign(new EventEmitter(),{_client:new EventEmitter(),game:{dimension:'overworld'}})
  function send(name,params) {
    const packet=reader.parsePacketBuffer(writer.createPacketBuffer({name,params})).data
    bot._client.emit(packet.name,packet.params)
  }
  return {bot,send}
}
test('Classic precipitation levels override contradictory edge labels through rain, thunder and clearing',()=>{
  const {bot,send}=fixture()
  events.weather(bot)
  const edges=[]
  bot.on('rain',()=>edges.push(bot.isRaining))
  bot.emit('game')
  const state=(reason,gameMode=0)=>send('game_state_change',{reason,gameMode})
  state('start_raining')
  state('rain_level_change',0)
  assert.equal(bot.isRaining,false)
  state('rain_level_change',0.01)
  state('stop_raining')
  state('rain_level_change',1)
  state('thunder_level_change',0.75)
  assert.equal(bot.isRaining,true)
  assert.equal(bot.thunderState,0.75)
  state('start_raining')
  state('rain_level_change',0)
  assert.deepEqual(edges,[true,false])
  state('rain_level_change',1)
  bot.game.dimension='the_nether'
  bot.emit('game')
  assert.equal(bot.isRaining,false)
  assert.equal(bot.thunderState,0)
})
test('real 26.1 world clock IDs are independent of dimension IDs; server age corrects drift',()=>{
  const {bot,send}=fixture()
  events.time(bot)
  const times=[]
  bot.on('time',()=>times.push(bot.time.timeOfDay))
  bot._client.emit('registry_data',{id:'minecraft:world_clock',entries:[
    {key:'minecraft:the_end'},{key:'minecraft:overworld'}
  ]})
  const clock=(id,totalTicks,rate)=>({id,totalTicks,partialTick:0,rate})
  send('update_time',{age:500000n,clockUpdates:[clock(1,418000,1),clock(0,6000,0)]})
  for(let i=0;i<10;i++) bot.emit('physicsTick')
  assert.deepEqual(times,[10000,10010])
  send('update_time',{age:508000n,clockUpdates:[]})
  assert.equal(bot.time.timeOfDay,18000)
  assert.equal(bot.time.isDay,false)
  send('update_time',{age:508020n,clockUpdates:[clock(1,23999,0)]})
  for(let i=0;i<20;i++) bot.emit('physicsTick')
  assert.equal(bot.time.timeOfDay,23999)
  send('update_time',{age:508040n,clockUpdates:[clock(1,23999,.5)]})
  for(let i=0;i<10;i++) bot.emit('physicsTick')
  assert.equal(bot.time.timeOfDay,4)
  bot.game.dimension='the_end'
  bot.emit('respawn')
  assert.equal(bot.time.timeOfDay,6000)
})
test('simultaneous chicken steps retain their individual volume and pitch',()=>{
  const {bot}=fixture()
  bot.entities={}
  const heard=[]
  events.sound(bot,class {})
  bot.on('soundEffectHeard',(name,pos,volume,pitch)=>heard.push([name,volume,pitch]))
  for(const [volume,pitch] of [[.15,1.2],[.1,.9]]){
    bot._client.emit('sound_effect',{sound:{data:{soundName:'minecraft:entity.chicken.step'}},x:0,y:0,z:0,volume,pitch})
  }
  assert.deepEqual(heard,[['entity.chicken.step',.15,1.2],['entity.chicken.step',.1,.9]])
})
test('explosion plays once at the exact centre even without knockback or broken blocks',t=>{
  const {bot,send}=fixture()
  class V { constructor(x,y,z){Object.assign(this,{x,y,z})} }
  const soundId=data.soundsByName['entity.generic.explode'].id-1
  global.soundMap={soundsIdToName:{[soundId]:'entity.generic.explode'}}
  t.after(()=>delete global.soundMap)
  const heard=[]
  events.sound(bot,V)
  bot.on('soundEffectHeard',(...args)=>heard.push(args))
  const center=new V(-5.5,120.25,1.5)
  send('explosion',{center,radius:3,blockCount:0,playerKnockback:null,
    explosionParticle:{type:'explosion'},sound:{soundId},blockParticles:[]})
  assert.equal(heard.length,1)
  assert.deepEqual(heard[0].slice(0,3),['entity.generic.explode',center,4])
  assert.ok(heard[0][3]>=.56 && heard[0][3]<=.84)
})
test('coordinate and entity sounds use decoded holder IDs once, inline sounds keep pitch and volume',t=>{
  const {bot,send}=fixture()
  class V {
    constructor(x,y,z){Object.assign(this,{x,y,z})}
    clone(){return new V(this.x,this.y,this.z)}
  }
  const soundId=data.soundsByName['entity.cow.ambient'].id-1
  global.soundMap={soundsIdToName:{[soundId]:'entity.cow.ambient'}}
  t.after(()=>delete global.soundMap)
  bot.entities={7:{position:new V(5,64,3)}}
  const heard=[]
  bot.on('soundEffectHeard',(...args)=>heard.push(args))
  events.sound(bot,V)
  const params={sound:{soundId},pitch:1.25,volume:.5,soundCategory:'neutral',seed:123n}
  send('sound_effect',{...params,x:24,y:512,z:-8})
  send('entity_sound_effect',{...params,entityId:7})
  send('entity_sound_effect',{...params,entityId:8})
  // The pinned server-side writer skips the zero selector for inline holders.
  // Decode the wire representation directly, as the browser does for Paper.
  const inline=reader.parsePacketBuffer(Buffer.concat([
    Buffer.from([0x74,0,30]),Buffer.from('minecraft:entity.sheep.ambient'),
    Buffer.from('0006073f0000003fa00000000000000000007b','hex')
  ])).data
  bot._client.emit(inline.name,inline.params)
  bot.entities[7].position.x=10
  assert.deepEqual(heard,[
    ['entity.cow.ambient',new V(3,64,-1),.5,1.25],
    ['entity.cow.ambient',new V(5,64,3),.5,1.25],
    ['entity.sheep.ambient',new V(5,64,3),.5,1.25]
  ])
})
