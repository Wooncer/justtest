import test from 'node:test'
import assert from 'node:assert/strict'
import {harness} from './vm.mjs'
import {fakeSheets} from './sheets-fake.mjs'

const change=(extra={})=>({tasks:[],drafts:[],removeDrafts:[],events:[],messages:[{chat_id:'101',text:'ok'}],...extra})
function fixture(){
  const db=fakeSheets()
  const {api}=harness({props:{SHEET_ID:'sheet'},services:{Sheets:db.service}})
  api.setupStore_()
  const apply=(id,build=()=>change())=>api.transact_(id,0,build)
  return {api,db,apply,lock:api.LockService.getScriptLock()}
}
test('D01 repeated setup and damaged header',()=>{
  const {api,db}=fixture()
  api.setupStore_()
  assert.equal(db.sheets.length,5)
  db.rows('Tasks')[0][1]='broken'
  const n=db.writes
  assert.throws(()=>api.setupStore_())
  assert.equal(db.writes,n)
  assert.equal(db.rows('Tasks')[0][1],'broken')
})
test('D02 atomic transaction, exact ids and out of order delivery',()=>{
  const {db,apply}=fixture()
  const n=db.writes
  assert.equal(apply('9007199254740993').state,'applied')
  assert.equal(db.writes,n+1)
  assert.equal(apply('9007199254740993',()=>assert.fail()).state,'duplicate')
  assert.equal(apply('9007199254740992').state,'applied')
  assert.equal(db.rows('Inbox').length,3)
  assert.equal(db.rows('Outbox').length,3)
})
test('D03 before and after commit failures',()=>{
  for(const when of ['before','after']){
    const {db,apply}=fixture()
    db.fail=when
    const build=()=>change({tasks:[{id:'T1'}],events:[{updateId:'1'}]})
    assert.throws(()=>apply(1,build))
    assert.equal(apply(1,build).state,when==='before'?'applied':'duplicate')
    for(const name of ['Tasks','Events','Outbox','Inbox']) assert.equal(db.rows(name).length,2)
  }
})
test('D04 contention and lock release',()=>{
  const {db,apply,lock}=fixture()
  const n=db.writes
  lock.waitLock()
  assert.throws(()=>apply(1))
  assert.ok(lock.hasLock())
  lock.releaseLock()
  assert.throws(()=>apply(1,()=>{throw Error()}))
  assert.ok(!lock.hasLock())
  assert.equal(db.writes,n)
})
test('D05 lease, stale results, delays, terminal states and abandoned final lease',()=>{
  const {api,db,apply}=fixture()
  apply(1)
  const [a]=api.claim_(0,1)
  assert.equal(a.payload.text,'ok')
  assert.equal(api.claim_(119999,1).length,0)
  const [b]=api.claim_(120000,1)
  assert.notEqual(a.leaseId,b.leaseId)
  const writes=db.writes
  api.settle_(a.id,a.leaseId,{ok:true,code:200},120001)
  assert.equal(db.writes,writes)
  api.settle_(b.id,b.leaseId,{ok:false,code:429,retryAfter:21},120001)
  assert.equal(api.claim_(141000,1).length,0)
  assert.equal(api.claim_(141001,1)[0].attempts,3)
  assert.equal(api.claim_(261001,1).length,0)
  assert.equal(db.rows('Outbox')[1][3],'FAILED')
  apply(2)
  function send(now,code){
    const [m]=api.claim_(now,1)
    api.settle_(m.id,m.leaseId,{ok:code===200,code},now)
  }
  send(0,500)
  assert.equal(api.claim_(59999,1).length,0)
  send(60000,0)
  assert.equal(api.claim_(239999,1).length,0)
  send(240000,503)
  apply(3)
  send(0,403)
  apply(4,s=>{assert.equal(s.failed,3);return change()})
  send(0,200)
  assert.equal(db.rows('Outbox')[4][3],'SENT')
  assert.equal(db.rows('Outbox')[4][2],null)
})
test('D06 literal strings, exact timestamps, boolean values and isolated clearing',()=>{
  const {apply}=fixture()
  const t={id:'T1',owner:'0002',doc:'00123',due:1700000000000,note:'=1+1',question:'+a',answer:'-b',
    started:0,closed:null,first:true,raised:false,kind:'@test'}
  apply(1,()=>change({tasks:[t],drafts:[{userId:'0002',id:'D1'},{userId:'3',id:'D2'}]}))
  apply(2,s=>{
    for(const [k,v] of Object.entries(t)) assert.equal(s.tasks[0][k],v)
    return change({removeDrafts:['0002']})
  })
  apply(3,s=>{
    assert.equal(s.drafts.length,1)
    assert.equal(s.drafts[0].id,'D2')
    return change()
  })
})
