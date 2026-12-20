'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const bed = require('../../site/logixy-bed')
const fishing = require('../../site/logixy-entities')

class Position {
  constructor(x,y,z) { Object.assign(this,{x,y,z}) }
  floored() { return new Position(Math.floor(this.x),Math.floor(this.y),Math.floor(this.z)) }
  offset(x,y,z) { return new Position(this.x+x,this.y+y,this.z+z) }
}

test('bed follows local server sleep, handles split metadata and restores the view without closing other menus', () => {
  const bot = Object.assign(new EventEmitter(), {
    _client:new EventEmitter(), entity:{id:2,position:new Position(4,64,6),yaw:1,pitch:.1},
    blockAt:() => ({getProperties:()=>({facing:'east'})})
  })
  const views=[], stack=[]
  const viewer={playerState:{reactive:{eyeHeight:1.62}},backend:{
    updateCamera:(p,yaw,pitch)=>views.push([p.x,p.y+1.62,p.z,yaw,pitch])
  }}
  bed.attach(bot,viewer,m=>stack.push(m.reactType),m=>stack.splice(stack.indexOf(m.reactType),1))
  const send=(key,value,entityId=2)=>bot._client.emit('entity_metadata',{
    entityId,metadata:[{key,type:key===6?'pose':'optional_block_pos',value}]
  })
  bot.emit('goingToSleep')
  send(6,2,99)
  assert.deepEqual(stack,[])
  assert.equal(views.length,0)
  send(6,2)
  send(14,{x:7,y:64,z:5})
  assert.deepEqual(stack,['bed'])
  assert.deepEqual(views.at(-1),[7.5,64.7625,5.5,Math.PI/2,0])
  stack.push('chat')
  bot.isSleeping=true
  send(14,undefined)
  send(6,0)
  assert.equal(bot.isSleeping,false)
  assert.deepEqual(stack,['chat'])
  assert.deepEqual(views.at(-1),[4,65.62,6,1,.1])
  send(6,2)
  bot.emit('wake')
  assert.equal(bed.render(bot,viewer),false)
  assert.deepEqual(stack,['chat'])
})

test('sunken float rides the surface, dips on a real bite, and leaves casts and land alone', () => {
  const p=new Position(1,61.6,2)
  const water={blockAt:pos=>({name:pos.y<64?'water':'air'})}
  const surface=fishing.waterSurface(water,p)
  assert.equal(surface,63+8/9)
  for (let time=0;time<2000;time+=50) {
    assert.ok(fishing.bobberY(p.y,surface,false,time)>surface)
    const dip=fishing.bobberY(p.y,surface,true,time)
    assert.ok(dip<surface)
    assert.ok(dip+.21>64, 'red band clears even a full-height water mesh')
  }
  assert.equal(fishing.waterSurface(water,new Position(1,64.4,2)),null)
  assert.equal(fishing.waterSurface({blockAt:()=>({name:'stone'})},p),null)
  assert.equal(fishing.bobberY(p.y,null,false,1000),61.6)
  assert.equal(p.y,61.6)
})

test('a deep correction and a transient chunk miss keep the float on the last water column', () => {
  const visual={}
  const bot={blockAt:p=>({name:p.y<64?'water':'air'})}
  const p=new Position(3,63.72,7)
  fishing.sampleFloat(bot,visual,p,0,false)
  const surface=visual.surface
  assert.ok(surface>63)
  fishing.sampleFloat(bot,visual,p.offset(0,-20,0),2000,false)
  assert.equal(visual.surface,surface)
  bot.blockAt=()=>null
  fishing.sampleFloat(bot,visual,p,2500,false)
  assert.equal(visual.surface,surface)
  fishing.sampleFloat(bot,visual,p,2501,true)
  assert.equal(visual.surface,null)
  fishing.sampleFloat(bot,visual,p,2600,false)
  assert.equal(visual.surface,null)
})

test('line ends at the projected tip even far from the original spawn', () => {
  const bobber={position:new Position(-2335,61.5,7800)}
  const owner={position:new Position(-2332,63,7793)}
  const tip=new Position(-2332.4,64.3,7794.1)
  const end=fishing.linePoints(bobber,owner,true,tip).at(-1)
  assert.deepEqual(bobber.position.offset(end.x,end.y,end.z),tip)
})
