import test from 'node:test'
import assert from 'node:assert/strict'
import {harness} from './vm.mjs'
import {fakeSheets} from './sheets-fake.mjs'

const A=201,B=202,P=203,R=204,X=205
const start=Date.UTC(2026,0,15,7)
function pilot(){
  const db=fakeSheets(),requests=[],failure={code:200}
  const users={[A]:{name:'А',role:'manager'},[B]:{name:'Б',role:'manager'},
    [P]:{name:'П',role:'helper'},[R]:{name:'Р',role:'lead'}}
  const h=harness({now:start,props:{USERS_JSON:JSON.stringify(users),SHEET_ID:'sheet',MODE:'pilot'},
    services:{Sheets:db.service,UrlFetchApp:{fetch(url,opt){
      const method=url.replace('https://api.telegram.org/botfixture/','')
      const data=JSON.parse(opt.payload)
      requests.push({method,data})
      const code=method==='sendMessage'?failure.code:200
      if (!code) throw Error('timeout')
      return {getResponseCode:()=>code,getContentText:()=>JSON.stringify({ok:code===200,parameters:{retry_after:8}})}
    }}}})
  Object.assign(h.api.Utilities,{
    formatDate(date,tz,pattern){
      if(tz!=='Europe/Moscow') throw Error()
      const s=new Date(+date+10800000).toISOString()
      const day=s.slice(8,10)+'.'+s.slice(5,7)+'.'+s.slice(0,4)
      return pattern==='dd.MM.yyyy'?day:day+' '+s.slice(11,16)
    },
    parseDate(s){
      const [d,m,y,h,n]=s.split(/[. :]/).map(Number)
      return new Date(Date.UTC(y,m-1,d,h-3,n))
    }
  })
  h.api.setupStore_()
  let seq=0,previous
  const post=event=>{previous=event;return h.post(event)}
  function send(id,value,group=false){
    const from={id,is_bot:false,first_name:'Тест'}
    const chat=group?{id:-1,type:'group'}:{id,type:'private',first_name:'Тест'}
    const message={message_id:++seq,date:Math.floor(h.api.Date.now()/1000),chat,from}
    if (value.includes('|')) return post({update_id:seq,callback_query:{id:String(seq),from,chat_instance:'123',
      message:{...message,from:{id:999,is_bot:true,first_name:'Бот'},text:'Карточка'},data:value}})
    return post({update_id:seq,message:{...message,text:value}})
  }
  const last=id=>requests.filter(r=>r.method==='sendMessage' && r.data.chat_id===String(id)).at(-1)?.data
  function key(id,op){
    const b=last(id).reply_markup.inline_keyboard.flat().find(b=>b.callback_data.startsWith(op+'|'))
    assert.ok(b,op)
    return b.callback_data
  }
  const click=(id,op)=>send(id,key(id,op))
  const rows=name=>db.rows(name).slice(1).map(row=>Object.fromEntries(db.rows(name)[0].map((k,i)=>[k,row[i]])))
  const tasks=()=>rows('Tasks')
  function create(id,text){
    const n=tasks().length
    send(id,'/new')
    click(id,'pass')
    send(id,text)
    assert.equal(tasks().length,n)
    const confirm=key(id,'confirm')
    send(id,confirm)
    assert.equal(tasks().length,n+1)
    return confirm
  }
  return {...h,users,requests,send,create,click,key,rows,tasks,last,db,failure,replay:()=>post(previous)}
}

test('F01 managers and helper, clarification to completion',()=>{
  const f=pilot()
  f.create(B,'77 14:00')
  f.create(A,'00123 15:00')
  const t=f.tasks()[1]
  assert.equal(t.doc,'00123')
  for(const id of [P,A]) assert.ok(f.last(id).text.includes(t.id))
  f.click(P,'take')
  f.advance(60000)
  f.click(P,'ask')
  f.send(P,'Какой язык?')
  assert.match(f.last(A).text,/Какой язык/)
  f.click(A,'reply')
  f.send(A,'Русский')
  assert.match(f.last(P).text,/Русский/)
  f.click(P,'done')
  assert.match(f.last(A).text,/Готово/)
  assert.deepEqual(f.rows('Events').filter(e=>e.taskId===t.id).map(e=>e.to),['NEW','WORK','WAIT','WORK','DONE'])
  assert.equal(f.tasks()[1].started,start)
  assert.equal(f.tasks()[1].closed,start+60000)
  assert.equal(f.tasks()[0].status,'NEW')
})

test('F02 duplicate update, other owner, stranger, group and revoked role',()=>{
  const f=pilot()
  const confirm=f.create(A,'00123 15:00')
  f.replay()
  f.send(A,confirm)
  const t=f.tasks()[0]
  for(const op of ['open','withdraw']){
    f.send(B,op+'|'+t.id+'|1')
    assert.doesNotMatch(f.last(B).text,/00123/)
  }
  const count=f.requests.length
  f.send(X,'/control')
  f.send(P,'/queue',true)
  delete f.users[A]
  f.props.USERS_JSON=JSON.stringify(f.users)
  f.send(A,'/mine')
  assert.equal(f.requests.length,count)
  assert.equal(f.tasks().length,1)
  assert.equal(f.rows('Events').length,1)
  assert.equal(f.tasks()[0].status,'NEW')
})

test('F03 tie resolution, earlier due first and stale decision',()=>{
  const f=pilot()
  f.create(A,'11 15:00')
  f.create(B,'22 15:00')
  const choice=f.key(P,'raise')
  f.create(A,'33 14:00')
  const [a,b,c]=f.tasks()
  f.send(P,choice)
  const buttons=f.last(R).reply_markup.inline_keyboard.flat().map(b=>b.callback_data).filter(s=>s.startsWith('first|'))
  assert.equal(buttons.length,2)
  f.send(R,buttons.find(s=>s.includes('|'+b.id+'|')))
  const after=f.tasks()
  f.send(R,buttons[0])
  assert.deepEqual(f.tasks(),after)
  f.send(P,'/queue')
  assert.deepEqual(f.last(P).reply_markup.inline_keyboard.flat().map(b=>b.callback_data.split('|')[1]),[c.id,b.id,a.id])
  assert.deepEqual(after.map(t=>t.due),[a.due,b.due,c.due])
})

test('F04 storage failure, literal formula, timeout, rate limit and recovery',()=>{
  const f=pilot()
  f.send(A,'/new')
  f.click(A,'pass')
  f.send(A,'001 15:00 =1+1')
  const confirm=f.key(A,'confirm')
  const count=f.requests.length
  f.db.fail='before'
  assert.throws(()=>f.send(A,confirm))
  assert.equal(f.requests.length,count)
  assert.equal(f.tasks().length,0)
  f.failure.code=0
  f.replay()
  assert.equal(f.tasks()[0].note,'=1+1')
  f.advance(60000)
  f.failure.code=429
  f.api.recoverQueue()
  f.failure.code=200
  f.advance(8000)
  f.api.recoverQueue()
  assert.ok(f.rows('Outbox').every(m=>m.state==='SENT'))
  assert.equal(f.tasks().length,1)
  assert.equal(f.rows('Events').length,1)
})

test('F05 pagination, local midnight and manual operation without AI',()=>{
  const f=pilot()
  assert.equal(f.props.AI_ENABLED,'false')
  assert.equal(f.props.VOICE_ENABLED,'false')
  f.send(A,'/new')
  f.click(A,'pass')
  for(const input of ['001 09:00','001 31.02.2026 15:00','001 15:00 '+'а'.repeat(181)]){
    f.send(A,input)
    assert.doesNotMatch(f.last(A).text,/Проверьте перед регистрацией/)
  }
  f.send(A,'/cancel')
  for(let i=1;i<=6;i++) f.create(A,i+' 15:00')
  f.send(A,'/mine')
  assert.match(f.last(A).text,/1\/2/)
  f.click(A,'mine')
  assert.match(f.last(A).text,/2\/2/)
  f.click(P,'take')
  f.click(P,'done')
  f.send(R,'/control')
  assert.match(f.last(R).text,/Готово сегодня 1/)
  f.advance(14*3600000)
  f.send(R,'/control')
  assert.match(f.last(R).text,/Готово сегодня 0/)
  assert.match(f.last(R).text,/Просрочено 5/)
  for(const {method,data} of f.requests){
    assert.ok(['sendMessage','answerCallbackQuery'].includes(method))
    for(const b of data.reply_markup?.inline_keyboard.flat()||[]) assert.ok(Buffer.byteLength(b.callback_data)<=64)
  }
})

test('F02 competing cancellation and take show current status to losing actor',()=>{
  const f=pilot()
  f.create(A,'001 15:00')
  const take=f.key(P,'take')
  f.click(A,'withdraw')
  f.send(P,take)
  assert.equal(f.tasks()[0].status,'CANCELLED')
  assert.match(f.last(P).text,/Отменено/i)
})

test('F02 competing take and cancellation show current status to losing actor',()=>{
  const f=pilot()
  f.create(A,'001 15:00')
  const withdraw=f.key(A,'withdraw')
  f.click(P,'take')
  f.send(A,withdraw)
  assert.equal(f.tasks()[0].status,'WORK')
  assert.match(f.last(A).text,/В работе/i)
})
