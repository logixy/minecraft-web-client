'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const monitor=require('../../site/logixy-connection')

function fixture() {
  let time=0
  const client=new EventEmitter(), notices=[],reports=[]
  const watch=monitor(client,()=>time,(text,retry)=>notices.push([text,!!retry]),msg=>reports.push(msg))
  const check=(ms,active=true)=>{time+=ms;watch.check(active)}
  const tick=()=>client.emit('writePacket','tick_end',{})
  return {client,notices,reports,check,tick}
}
test('a play stall offers one manual retry, then clears on two-way traffic',()=>{
  const {client,notices,reports,check,tick}=fixture()
  check(7900);tick()
  assert.equal(notices.length,0)
  check(200);check(12000);check(5000)
  assert.deepEqual(notices.map(n=>n[1]),[false,true])
  client.emit('packet')
  check(10)
  assert.equal(notices.length,2)
  tick();check(10)
  assert.match(notices[2][0],/восстановлен/)
  assert.equal(reports.length,1)
})
test('hidden tabs, disabled physics and closed sessions do not prompt reconnect',()=>{
  const {client,notices,reports,check}=fixture()
  check(60000,false);check(1000)
  assert.equal(notices.length,0)
  client.emit('packet')
  check(7100)
  assert.match(reports[0],/ticks/)
  client.emit('end')
  check(60000)
  assert.equal(notices.at(-1)[0],'')
  assert.equal(client.listenerCount('writePacket'),0)
  assert.equal(client.listenerCount('packet'),0)
})
test('parse warnings are rate limited and omit packet contents',()=>{
  const {client,notices,reports}=fixture()
  for(let i=0;i<50;i++) client.emit('warning',Error('private'))
  assert.equal(notices.length,1)
  assert.deepEqual(reports,['Game event skipped: protocol_warning'])
})

test('one-way loss is detected despite incoming packets and outgoing ticks',()=>{
  const client=Object.assign(new EventEmitter(),{version:'26.1',state:'play'})
  let t=0
  const sent=[],reports=[],messages=[]
  client.write=(name,data)=>sent.push([name,data])
  const watch=monitor(client,()=>t,text=>messages.push(text),msg=>reports.push(msg))
  for(t=1000;t<=12000;t+=1000) {
    client.emit('packet',{}, {name:'update_time'})
    client.emit('writePacket','tick_end')
    watch.check(true)
  }
  assert.match(reports[0],/roundtrip/)
  assert.ok(sent.every(([name])=>name==='ping_request'))
  client.emit('packet',sent.at(-1)[1],{name:'ping_response'})
  watch.check(true)
  assert.match(messages.at(-1),/восстановлен/)
})
test('missing dig acknowledgement or repeated unseen drops trigger distinct warnings',()=>{
  for(const status of [2,4]) {
    let t=0
    const client=new EventEmitter(),reports=[],messages=[]
    const bot={game:{gameMode:'survival'},heldItem:{},quickBarSlot:0,registry:{entitiesByName:{item:{id:71}}}}
    const watch=monitor(client,()=>t,text=>messages.push(text),msg=>reports.push(msg),bot)
    for (const sequence of [41,42]) client.emit('writePacket','block_dig',{status,sequence})
    client.emit('packet',{sequenceId:40},{name:'acknowledge_player_digging'})
    t=6100
    watch.check(true)
    assert.match(reports[0],status===2?/dig_ack/:/drop_unseen/)
    if(status===2) client.emit('packet',{sequenceId:42},{name:'acknowledge_player_digging'})
    else client.emit('packet',{type:71},{name:'spawn_entity'})
    watch.check(true)
    assert.match(messages.at(-1),/восстановлен/)
  }
})
