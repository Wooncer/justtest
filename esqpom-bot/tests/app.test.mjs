import test from 'node:test'
import assert from 'node:assert/strict'
import {harness} from './vm.mjs'
import {fakeSheets} from './sheets-fake.mjs'

function formatDate(date,tz,pattern){
  const values=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:tz,year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date)
    .map(p=>[p.type,p.value]))
  const {day,month,year,hour,minute}=values
  return pattern==='dd.MM.yyyy'?day+'.'+month+'.'+year:day+'.'+month+'.'+year+' '+hour+':'+minute
}
function parseDate(s,tz){
  const [day,month,year,hour,minute]=s.split(/[. :]/).map(Number)
  const target=Date.UTC(year,month-1,day,hour,minute)
  let date=new Date(target)
  for(let i=0;i<3;i++){
    const [d,m,y,h,n]=formatDate(date,tz).split(/[. :]/).map(Number)
    date=new Date(+date+target-Date.UTC(y,m-1,d,h,n))
  }
  return date
}
function fixture(){
  const db=fakeSheets(), triggers=[]
  const ScriptApp={getProjectTriggers:()=>triggers.slice(),
    deleteTrigger:t=>triggers.splice(triggers.indexOf(t),1),
    newTrigger:name=>({timeBased(){return this},everyMinutes(n){assert.equal(n,5);return this},
      create(){triggers.push({getHandlerFunction:()=>name})}})}
  const mode={code:200}
  let underLock=false
  const h=harness({props:{MODE:'pilot',SHEET_ID:'sheet'},services:{Sheets:db.service,ScriptApp},
    fetch:call=>{
      underLock ||= h.api.LockService.getScriptLock().hasLock()
      return {status:mode.code,body:{ok:mode.code===200}}
    }})
  Object.assign(h.api.Utilities,{parseDate,formatDate})
  h.api.setupStore_()
  function send(id,value,user=103){
    const from={id:user},chat={id:user,type:'private'}
    return h.post({update_id:id,...(typeof value==='string' && value.includes('|') ?
      {callback_query:{id:'cb'+id,from,message:{chat},data:value}}:
      {message:{from,chat,...(typeof value==='string'?{text:value}:value)}})})
  }
  function prepare(){send(1,'/new');send(2,'pass|D1|1');send(3,'001 15:00 тест')}
  return {...h,db,mode,triggers,send,prepare,underLock:()=>underLock}
}

test('E01 webhook to transaction to Telegram',()=>{
  const h=fixture()
  h.prepare()
  h.send(4,'confirm|D1|3')
  assert.equal(h.db.rows('Tasks')[1][3],'001')
  assert.deepEqual(h.calls.slice(-3).map(c=>c.method),['answerCallbackQuery','sendMessage','sendMessage'])
  assert.deepEqual(h.calls.slice(-2).map(c=>c.payload.chat_id),['103','102'])
  assert.ok(h.calls.at(-1).payload.text.includes('T4'))
  assert.ok(!h.underLock())
  assert.ok(h.calls.every(c=>!('_role' in c.payload)))
  h.props.TZ=''
  h.send(5,'/new')
  assert.equal(h.db.rows('Inbox').length,5)
})
test('E02 local date, nonexistent and ambiguous times',()=>{
  const {api}=fixture()
  const parse=(s,tz='Europe/Moscow')=>api.parseDue_(s,Date.UTC(2026,0,1,22),tz)
  assert.equal(parse('001 01:01').due,Date.UTC(2026,0,1,22,1))
  assert.equal(parse('001 01:01').doc,'001')
  assert.equal(parse('001 00:59'),null)
  assert.equal(parse('001 29.02.2027 18:00'),null)
  assert.ok(parse('001 29.02.2028 18:00'))
  for(const s of ['001 08.03.2026 02:30','001 01.11.2026 01:30'])
    assert.equal(parse(s,'America/New_York'),null)
})
test('E03 repeated callback, unknown direct actor, removal and role change',()=>{
  const h=fixture()
  h.prepare()
  h.send(4,'confirm|D1|3')
  h.send(4,'confirm|D1|3')
  assert.equal(h.db.rows('Tasks').length,2)
  const before=h.calls.length
  h.api.processUpdate_({userId:'999',updateId:5,op:'control'},h.api.config_())
  assert.equal(h.calls.length,before)
  for(const role of ['lead',null]){
    const f=fixture()
    f.mode.code=503
    f.send(1,'/mine')
    const users=JSON.parse(f.props.USERS_JSON)
    if(role){users[103].role=role; users[101].role='manager'} else delete users[103]
    f.props.USERS_JSON=JSON.stringify(users)
    f.advance(60000)
    f.api.recoverQueue()
    assert.equal(f.calls.length,1)
    assert.equal(f.db.rows('Outbox')[1][3],'FAILED')
  }
})
test('E04 no ack on lost write, recovery after delivery failure',()=>{
  const h=fixture()
  h.prepare()
  const count=h.calls.length
  h.db.fail='before'
  assert.throws(()=>h.send(4,'confirm|D1|3'))
  assert.equal(h.calls.length,count)
  h.mode.code=500
  h.send(4,'confirm|D1|3')
  assert.equal(h.db.rows('Tasks').length,2)
  h.mode.code=200
  h.advance(60000)
  h.api.recoverQueue()
  assert.equal(h.calls.at(-1).payload.chat_id,'102')
  assert.ok(h.db.rows('Outbox').slice(1).every(r=>r[3]==='SENT'))
  assert.equal(h.db.rows('Tasks').length,2)
})
test('E05 manual input, status and failed notices without AI',()=>{
  const h=fixture()
  h.send(8,'001 15:00')
  h.send(9,{voice:{file_id:'fixture'}})
  assert.ok(h.calls.at(-1).payload.text.includes('/new'))
  assert.equal(h.db.rows('Tasks').length,1)
  h.prepare()
  h.send(4,'confirm|D1|3')
  h.send(5,'take|T4|1',102)
  assert.match(h.calls.at(-1).payload.text,/В работе/)
  h.mode.code=403
  h.send(6,'done|T4|2',102)
  h.mode.code=200
  h.send(7,'/control',101)
  assert.match(h.calls.at(-1).payload.text,/2/)
  assert.equal(h.calls.at(-1).payload.chat_id,'101')
  assert.ok(h.calls.every(c=>['sendMessage','answerCallbackQuery'].includes(c.method)))
  assert.ok(!Object.keys(h.props).some(k=>k.includes('KEY')))
})
test('E06 one recovery trigger, expired lease and selective draft cleanup',()=>{
  const h=fixture()
  h.api.setupRecovery()
  h.api.setupRecovery()
  assert.equal(h.triggers.length,1)
  h.send(1,'/new')
  h.advance(1700000)
  h.send(2,'/new',101)
  const now=h.api.Date.now()
  h.api.transact_(3,now,()=>({tasks:[],drafts:[],removeDrafts:[],events:[],
    messages:[{chat_id:'103',text:'retry',_role:'manager'}]}))
  h.api.claim_(now,1)
  h.advance(120000)
  h.api.recoverQueue()
  assert.equal(h.calls.at(-1).payload.text,'retry')
  assert.equal(h.db.rows('Drafts')[1][0],null)
  assert.equal(h.db.rows('Drafts')[2][0],'101')
  h.api.stopRecovery()
  assert.equal(h.triggers.length,0)
})
