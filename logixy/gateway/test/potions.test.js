'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const mc=require('minecraft-protocol')
const registry=require('prismarine-registry')('26.1')
const potions=require('../../site/logixy-potions')
const serializer=mc.createSerializer({isServer:true,version:'26.1',state:'play'})
const parser=mc.createDeserializer({isServer:false,version:'26.1',state:'play'})

function slot(name, potionId, extra={}) {
  const item={itemId:registry.itemsByName[name].id,itemCount:1,addedComponentCount:1,removedComponentCount:0,
    components:[{type:'potion_contents',data:{potionId,customEffects:[],...extra}}],removeComponents:[]}
  const packet=serializer.createPacketBuffer({name:'set_slot',params:{windowId:0,stateId:3,slot:36,item}})
  return {...parser.parsePacketBuffer(packet).data.params.item,name}
}
test('real 26.1 slots distinguish all bottle types and preserve native potion colors',()=>{
  for(const name of ['potion','splash_potion','lingering_potion']) {
    const items=Array.from({length:46},(_,id)=>slot(name,id))
    assert.equal(potions.color(items[0]),0x385dc6)
    assert.equal(potions.color(items[24]),0xf82423)
    assert.equal(potions.color(items[34]),0xffc700)
    assert.equal(potions.color(items[13]),potions.color(items[14]))
    assert.equal(new Set(items.map(potions.color)).size,22)
    assert.notEqual(potions.label(items[13],registry.language),potions.label(items[14],registry.language))
    assert.match(potions.label(items[25],registry.language),/Healing II/)
  }
})
test('server overrides include black; hidden effects are ignored and original components remain intact',()=>{
  for(const customColor of [0,0x33aabb]) assert.equal(potions.color(slot('potion',24,{customColor})),customColor)
  const effect=(id,showParticles)=>({id,details:{amplifier:0,duration:200,ambient:false,showParticles,showIcon:true}})
  const item=slot('potion',null,{customEffects:[effect(5,true),effect(4,false)]})
  const original=structuredClone(item)
  assert.equal(potions.color(item),0xf82423)
  assert.deepEqual(item,original)
})
