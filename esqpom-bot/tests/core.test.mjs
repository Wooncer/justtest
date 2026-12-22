import test from 'node:test'
import assert from 'node:assert/strict'
import {harness} from './vm.mjs'

const users={'1':{role:'lead'},'2':{role:'helper'},'3':{role:'manager'},'4':{role:'manager'}}
const task=(i,extra={})=>({id:'T'+i,owner:'3',kind:'pass',doc:'001',due:100,note:'',
  status:'NEW',rev:1,created:i,started:null,closed:null,question:'',answer:'',raised:false,first:false,...extra})
function fixture(tasks=[]) {
  const {api}=harness()
  const state={tasks,drafts:[],events:[]}
  const ctx={now:50,tz:'UTC',users,kinds:{pass:'Паспорт'},
    parseDue:s=>s==='bad'?null:{doc:'001',due:100,note:s},
    formatDue:t=>t<40?'31.12.2025 23:59':'01.01.2026 00:01'}
  let seq=0
  function act(userId,op,ref='',rev=0,text=''){
    const before=JSON.stringify(state)
    const result=structuredClone(api.decide_(state,{userId,op,ref,rev,text,updateId:++seq,role:'lead'},ctx))
    assert.equal(JSON.stringify(state),before)
    for(const [key,id] of [['tasks','id'],['drafts','userId']])
      for(const row of result[key]) state[key]=state[key].filter(t=>t[id]!==row[id]).concat(row)
    state.drafts=state.drafts.filter(d=>!result.removeDrafts.includes(d.userId))
    state.events.push(...result.events)
    return result
  }
  return {state,ctx,act}
}
function reject(r){
  assert.equal(r.views[0].screen,'notice')
  assert.equal(r.tasks.length+r.events.length+r.drafts.length,0)
  assert.deepEqual(Object.keys(r.views[0].data),['text'])
}
function draft(act){
  assert.equal(act(3,'new').views[0].screen,'kind')
  assert.equal(act(3,'pass','D1',1).views[0].screen,'input')
  return act(3,'text','',0,'note')
}
test('B01 draft, version, cancellation, TTL',()=>{
  const {act,ctx}=fixture()
  assert.equal(draft(act).views[0].screen,'check')
  reject(act(3,'new'))
  reject(act(3,'confirm','D1',2))
  assert.deepEqual(act(3,'cancel','D1',3).removeDrafts,['3'])
  const d=act(3,'new').drafts[0]
  ctx.now+=1800000
  reject(act(3,'pass',d.id,d.rev))
})
test('B02 full lifecycle and recipients',()=>{
  const {act,state}=fixture()
  draft(act)
  assert.deepEqual(act(3,'confirm','D1',3).views.map(v=>v.to),['3','2'])
  assert.equal(act(2,'take','T4',1).tasks[0].started,50)
  act(2,'ask','T4',2)
  assert.deepEqual(act(2,'text','',0,'question').views.map(v=>v.to),['2','3'])
  act(3,'reply','T4',3)
  assert.equal(act(3,'text','',0,'answer').views[1].data.task.answer,'answer')
  assert.equal(act(2,'done','T4',4).views[1].to,'3')
  assert.deepEqual(state.events.map(e=>e.to),['NEW','WORK','WAIT','WORK','DONE'])
  assert.equal(state.tasks[0].closed,50)
})
test('B03 permissions and forged role',()=>{
  const {act}=fixture([task(1)])
  for(const [id,op] of [[4,'open'],[4,'withdraw'],[3,'take'],[3,'fake'],[1,'take']])
    reject(act(id,op,'T1',1))
  reject(act(3,'control'))
  assert.deepEqual(act(9,'open','T1',1).views,[])
})
test('B04 repeated confirm and competing operations',()=>{
  const {act}=fixture()
  draft(act)
  act(3,'confirm','D1',3)
  reject(act(3,'confirm','D1',3))
  act(2,'take','T4',1)
  const lateWithdraw=act(3,'withdraw','T4',1)
  reject(lateWithdraw)
  assert.match(lateWithdraw.views[0].data.text,/В работе/)
  const outsider=act(4,'withdraw','T4',1)
  reject(outsider)
  assert.doesNotMatch(outsider.views[0].data.text,/В работе|T4/)
  const other=fixture([task(1)])
  other.act(3,'withdraw','T1',1)
  const lateTake=other.act(2,'take','T1',1)
  reject(lateTake)
  assert.match(lateTake.views[0].data.text,/Отменено/)
})
test('B05 order, pages, waiting and local date',()=>{
  const {act}=fixture([task(1,{created:2}),task(2),task(3,{first:true}),task(4,{due:30}),
    task(5),task(6),task(7,{status:'WAIT',due:40}),task(8,{status:'DONE',closed:40}),
    task(9,{status:'DONE',closed:39}),task(10,{status:'CANCELLED',closed:40})])
  const list=(op,page='')=>act(2,op,page).views[0].data.items.map(t=>t.id)
  assert.deepEqual(list('queue'),['T4','T3','T1','T2','T5'])
  assert.deepEqual(list('queue','2'),['T6'])
  assert.deepEqual(list('waiting'),['T7'])
  assert.deepEqual(act(1,'control').views[0].data,{open:7,late:2,waiting:1,doneToday:1,conflicts:[]})
})
test('B06 pair selection, clearance, stale decisions',()=>{
  const {act,state}=fixture([task(2,{first:true}),task(1),task(3)])
  const raised=act(2,'raise','T3',1)
  assert.deepEqual(raised.tasks.map(t=>t.id).sort(),['T1','T3'])
  assert.equal(raised.views[1].to,'1')
  assert.deepEqual(raised.views[0].data.actions,['take'])
  reject(act(2,'raise','T2',1))
  reject(act(1,'first','T2',1))
  const resolved=act(1,'first','T3',2)
  assert.equal(resolved.tasks.length,3)
  assert.ok(resolved.views[1].data.actions.includes('raise'))
  assert.deepEqual(state.tasks.filter(t=>t.first).map(t=>t.id),['T3'])
  assert.ok(state.tasks.every(t=>!t.raised))
  reject(act(1,'first','T1',2))
})
test('B07 leaving NEW clears both flags and prevents repeated closing',()=>{
  for(const [id,op] of [[2,'take'],[3,'withdraw']]){
    const {act,state}=fixture([task(1),task(2)])
    act(2,'raise','T1',1)
    assert.equal(act(id,op,'T2',2).tasks.length,2)
    assert.ok(state.tasks.every(t=>!t.raised))
    reject(act(1,'first','T1',2))
    if(id===2) act(2,'done','T2',3)
    reject(act(id,id===2?'done':op,'T2',4))
  }
})
test('B08 bad date, expired due, long and empty text',()=>{
  const {act,ctx}=fixture()
  act(3,'new')
  act(3,'pass','D1',1)
  for(const s of ['bad',' ','x'.repeat(181),'a\nb']) reject(act(3,'text','',0,s))
  act(3,'text','',0,'ok')
  ctx.now=100
  reject(act(3,'confirm','D1',3))
})
