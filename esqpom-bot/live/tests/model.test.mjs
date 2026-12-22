import {seed} from './fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,visible,overdue} from '../server/model.js'
const now=Date.now(), original=seed(now)
function act(s,u,type,i,extra={}){
  const {id,rev}=s.tasks[i]
  return apply(s,u,{type,id,rev,...extra},now)
}
test('roles and visibility',()=>{
  const v=visible(original,'m1')
  assert(v.tasks.every(x=>x.author==='m1'))
  assert.throws(()=>visible(original,'?'))
  assert.throws(()=>act(original,'m1','take',5))
  assert.throws(()=>act(original,'m2','cancel',5))
  assert.throws(()=>act(original,'lead','finish',0))
  assert.throws(()=>act(original,'helper','cancel',5))
  assert.throws(()=>act(original,'helper','finish',1))
  assert.throws(()=>act(original,'m2','answer',1,{text:'x'}))
})
test('workflow, stale clicks, messages and expiry',()=>{
  let s=act(original,'helper','take',5)
  assert.equal(original.tasks[5].started,null)
  assert.throws(()=>act(s,'helper','take',5,{rev:1}))
  assert.throws(()=>act(s,'helper','ask',5,{text:' '}))
  s=act(s,'helper','ask',5,{text:'Когда?'})
  s=act(s,'m1','answer',5,{text:'Сейчас'})
  assert.equal(s.tasks[5].status,'active')
  assert(overdue(s.tasks[5],now+86400000))
  s=act(s,'helper','finish',5)
  assert(!overdue(s.tasks[5],now+86400000))
  assert.equal(s.tasks[5].history.length,5)
})
test('collision, cancellation and ordering',()=>{
  const [a,b]=original.tasks.slice(2,4)
  for(const [u,type] of [['helper','take'],['m3','cancel']]){
    const s=act(original,u,type,2)
    assert.equal(s.tasks[3].peer,null)
    assert.equal(s.tasks[2].peer,null)
  }
  assert.throws(()=>act(original,'helper','resolve',3,{other:a.id,otherRev:a.rev}))
  const s=act(original,'lead','resolve',3,{other:a.id,otherRev:a.rev})
  assert.equal(visible(s,'lead').tasks[2].id,b.id)
  assert.equal(s.tasks[3].due,a.due)
  assert.throws(()=>act(s,'helper','dispute',2,{other:b.id,otherRev:b.rev}))
  assert.throws(()=>act(s,'helper','dispute',5,{other:b.id,otherRev:s.tasks[3].rev}))
})
test('empty, validation and create retries',()=>{
  const s={...original,tasks:[]}
  assert.deepEqual(visible(s,'helper').tasks,[])
  const a={type:'create',rev:s.rev,number:'001',category:'Паспорт',due:now+60000}
  for(const bad of [{number:''},{number:3},{category:'?'},{due:now},{note:'x'.repeat(801)}])
    assert.throws(()=>apply(s,'lead',{...a,...bad},now))
  const next=apply(s,'lead',a,now)
  assert.equal(next.tasks[0].number,'001')
  assert.throws(()=>apply(next,'lead',a,now))
  assert.throws(()=>apply(s,'helper',a,now))
})
test('private dispute data',()=>{
  const a=original.tasks[2], b=original.tasks[3]
  for(const u of ['helper','lead'])assert.equal(visible(original,u).tasks[2].peer,b.id)
  for(const s of [original,act(original,'m4','cancel',3),act(original,'lead','resolve',2,{other:b.id,otherRev:b.rev})]){
    const v=visible(s,'m3')
    assert.equal(v.tasks.find(t=>t.id===a.id).peer,null)
    assert(!JSON.stringify(v).includes(b.number))
    assert(!JSON.stringify(v).includes('m4'))
  }
  for(const number of ['   ','\u200b','1\u202e2','\n1'])
    assert.throws(()=>apply(original,'lead',{type:'create',rev:original.rev,number,category:'Паспорт',due:now+60000},now))
})
