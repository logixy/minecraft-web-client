'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {setTimeout:delay}=require('node:timers/promises')
const mc=require('minecraft-protocol')
const registry=require('prismarine-registry')('26.1')

// Only the isolated loopback Paper/Via fixture, never a production player.
test('Paper 26.3 / Via 26.1: food while targeting stone', {
  skip:process.env.LOGIXY_FOOD_LAB!=='1',timeout:30000
},async()=>{
  const fd=fs.openSync('/home/logic/classic-webplay/stage/inventory-lab/console',fs.constants.O_WRONLY|fs.constants.O_NONBLOCK)
  const cmd=line=>fs.writeSync(fd,line+'\n')
  const client=mc.createClient({host:'127.0.0.1',port:25583,username:'WebPlayProbe',auth:'offline',version:'26.1'})
  let food,count,entityId,completed=0,sequence=0
  client.on('login',p=>{entityId=p.entityId})
  client.on('position',p=>{
    client.write('teleport_confirm',{teleportId:p.teleportId})
    client.write('position_look',{x:p.x,y:p.y,z:p.z,yaw:0,pitch:90,flags:{onGround:true}})
  })
  client.on('entity_status',p=>{if(p.entityId===entityId && p.entityStatus===9) completed++})
  client.on('update_health',p=>{
    food=p.food
    if(!p.health) client.write('client_command',{actionId:0})
  })
  client.on('set_slot',p=>{if(p.slot===36 && p.item.itemId===registry.itemsByName.bread.id) count=p.item.itemCount})
  const place=hand=>client.write('block_place',{hand,location:{x:0,y:119,z:0},direction:1,
    cursorX:.5,cursorY:1,cursorZ:.5,insideBlock:false,worldBorderHit:false,sequence:0})
  const eat=()=>client.write('use_item',{hand:0,sequence:++sequence,rotation:{x:0,y:90}})
  const release=()=>client.write('block_dig',{status:5,location:{x:0,y:0,z:0},face:0,sequence:0})
  try {
    await new Promise(resolve=>client.once('window_items',resolve))
    client.write('player_loaded',{})
    cmd('gamemode survival WebPlayProbe')
    cmd('fill -1 119 -1 1 119 1 minecraft:stone')
    cmd('tp WebPlayProbe 0.5 120 0.5 0 90')
    cmd('clear WebPlayProbe')
    client.write('held_item_slot',{slotId:0})
    cmd('item replace entity WebPlayProbe hotbar.0 with minecraft:bread 6')
    cmd('effect give WebPlayProbe minecraft:hunger 3 150 true')
    await delay(3500)
    assert.ok(food<20,`food=${food}`)
    assert.equal(count,6)
    const before=food
    place(0);eat();place(1)
    for(let i=0;i<9;i++){await delay(200);place(0);place(1)}
    release()
    await delay(200)
    console.log('repeated placement', {before,food,count,completed})
    assert.equal(count,6)
    assert.equal(completed,0)
    const start=count,initial=food
    place(0);eat()
    await delay(2100)
    release()
    await delay(200)
    console.log('single interaction',{initial,food,count,completed})
    assert.equal(count,start-1)
    assert.equal(food,Math.min(initial+5,20))
    assert.equal(completed,1)
  } finally {
    client.end()
    fs.closeSync(fd)
  }
})
