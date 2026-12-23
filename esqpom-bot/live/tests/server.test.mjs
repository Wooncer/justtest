import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {database} from '../scripts/local-db.mjs'
import {random,digest} from '../server/util.js'
import {handle} from '../server/router.js'
import {parseFields,localDue} from '../server/parse.js'
const pw='тестовый образец'
const manager={name:'Миша Иванов',password:pw,role:'lead'}
const job={type:'create',category:'Паспорт',number:'0044',note:'Проба',due:Date.now()+3600000,rev:0}
async function fixture(t,DB=database()){
  const key=random()
  const env={DB,OWNER_SETUP_HASH:await digest(key),BRANCH_UTC:'3',PASSWORD_PEPPER:random(),SPEECH_MASTER:random(),TELEGRAM_SECRET:random(),BOT_TOKEN:'test-stub'}
  t.after(()=>env.DB.close())
  const call=async(path,b,token='',status=200,extra={})=>{
    const headers={'content-type':'application/json',...extra}
    if(token)headers.authorization='Bearer '+token
    const req=new Request('https://queue.test/api/'+path,{method:b===undefined?'GET':'POST',body:JSON.stringify(b),headers})
    const r=await handle(req,env,{})
    const result=r.headers.get('content-type').includes('json')?await r.json():await r.text()
    assert.equal(r.status,status,path+' '+(result.error??''))
    return result
  }
  const boss={key,name:'Ирина Ветрова',password:pw}
  const create=async()=>{const {token}=await call('setup',boss);return token}
  const open=lead=>call('admin',{type:'registration',registration:true},lead)
  const auth=async()=>{const lead=await create();await open(lead);const {token:m}=await call('register',manager);return {lead,m}}
  return {call,boss,create,open,auth,env}
}
test('new installation requires the lead to add staff or explicitly open registration',async t=>{
  const {call,boss,create,open}=await fixture(t)
  assert.equal((await call('config')).registration,false)
  const lead=await create()
  assert.equal((await call('config')).registration,false)
  await call('register',manager,'',403)
  await call('setup',{...boss,name:'Замена'},'',409)
  await call('admin',{type:'create',...manager,role:'manager'},lead)
  const helper={name:'Орлова Анна',password:pw}
  await call('admin',{type:'create',...helper,role:'helper'},lead)
  const {token}=await call('login',{...manager,name:'Миша'})
  assert.equal((await call('state',undefined,token)).me.role,'manager')
  assert.equal((await call('state',undefined,(await call('login',helper)).token)).me.role,'helper')
  await call('admin',{type:'registration',registration:true},token,403)
  assert.equal((await open(lead)).registration,true)
})
test('migration closes legacy open registration and keeps lead, session and tasks',async t=>{
  const DB=database('0000_dispatcher.sql')
  const {call,boss,create,open}=await fixture(t,DB)
  const lead=await create()
  await call('action',job,lead)
  const before=await call('state',undefined,lead)
  assert.equal(DB.prepare('SELECT registered FROM branch').first().registered,1)
  DB.prepare(readFileSync('drizzle/0001_close_registration.sql','utf8')).run()
  assert.equal(DB.prepare('SELECT registered FROM branch').first().registered,1)
  assert.deepEqual(await call('state',undefined,lead),before)
  assert.equal((await call('config')).registration,false)
  await call('register',manager,'',403)
  await call('setup',{...boss,name:'Замена'},'',409)
  await call('admin',{...manager,type:'create',role:'manager'},lead)
  assert.equal((await call('state',undefined,(await call('login',manager)).token)).me.role,'manager')
  assert.equal((await open(lead)).registration,true)
  await call('register',{...manager,name:'Орлова Анна'})
})
test('first user, permissions, sessions and passwords',async t=>{
  const {call,boss,env,auth}=await fixture(t)
  assert.equal((await call('config')).ready,false)
  await call('setup',{...boss,key:'no'},'',403)
  await call('register',manager,'',403)
  await call('state',undefined,'',401)
  const {lead,m}=await auth()
  await call('setup',{...boss,name:'Замена'},'',409)
  await call('register',{...manager,name:'  МИША   Иванов '},'',409)
  await call('login',{...manager,password:'не совпадает'},'',401)
  await call('state',undefined,m,403,{origin:'https://example.net'})
  assert.equal((await call('state',undefined,m)).me.role,'manager')
  assert.equal((await call('state',undefined,m)).users.length,1)
  await call('admin',undefined,m,403)
  const current=await call('admin',undefined,lead)
  const id=current.users.find(u=>u.role==='manager').id
  assert(!JSON.stringify(current).match(/salt|verifier|link_hash|тестовый образец/))
  await call('admin',{type:'role',role:'lead',id},lead,400)
  await call('admin',{type:'active',active:false,id:current.users[0].id},lead,403)
  await call('admin',{type:'registration',registration:false},lead)
  await call('register',{...manager,name:'Кто То'},'',403)
  await call('admin',{type:'password',id,password:'новый тест'},lead)
  await call('state',undefined,m,401)
  await call('login',manager,'',401)
  const {token}=await call('login',{...manager,password:'новый тест'})
  await call('admin',{type:'active',id,active:false},lead)
  await call('state',undefined,token,401)
  await call('login',{...manager,password:'новый тест'},'',401)
  await call('logout',{},lead)
  await call('state',undefined,lead,401)
  assert(!JSON.stringify(env.DB.prepare('SELECT * FROM staff').all()).includes(pw))
})
test('same data across sessions, isolation, concurrency, linked cancellation',async t=>{
  const {call,auth}=await fixture(t)
  const {lead,m}=await auth()
  const {token:b}=await call('register',{...manager,name:'Вера Широва'})
  const result=await call('admin',{type:'create',name:'Анна Ветрова',password:pw,role:'helper'},lead)
  assert.equal(result.users.length,4)
  const {token:h}=await call('login',{name:'Анна Ветрова',password:pw})
  await call('action',job,h,403)
  const one=await call('action',job,m)
  assert.equal(one.tasks[0].number,'0044')
  assert.equal((await call('state',undefined,b)).tasks.length,0)
  await call('action',job,m,409)
  await call('action',{...job,number:'0007',rev:1},b)
  const [a,c]=(await call('state',undefined,h)).tasks
  await call('action',{type:'dispute',id:a.id,rev:a.rev,other:c.id,otherRev:c.rev},h)
  const first=(await call('state',undefined,m)).tasks[0]
  assert.equal(first.peer,null)
  await call('action',{type:'cancel',id:first.id,rev:first.rev},m)
  const other=(await call('state',undefined,b)).tasks[0]
  assert.equal(other.peer,null)
  await call('action',{type:'take',id:other.id,rev:other.rev},h)
  await call('action',{type:'take',id:other.id,rev:other.rev},h,409)
  assert.equal((await call('state',undefined,lead)).tasks[0].status,'active')
})
test('Moscow deadlines and spoken numbers',()=>{
  const now=Date.parse('2026-03-08T20:45:00Z'),env={BRANCH_UTC:'3'}
  for(const input of ['Паспорт по заказу 00123 завтра к 15:30','паспорт номер ноль ноль сто двадцать три завтра в пятнадцать часов тридцать минут']){
    const d=parseFields(env,{},input,now)
    assert.equal(d.number,'00123')
    assert.equal(d.category,'Паспорт')
    assert.equal(localDue(env,d.due),'09.03.2026 в 15:30 (UTC+3)')
  }
  const d=parseFields(env,{},'копия УПД завтра',now)
  const due=parseFields(env,{...d,step:'due'},'12:00',now).due
  assert.equal(localDue(env,due),'09.03.2026 в 12:00 (UTC+3)')
  assert.equal(parseFields(env,{},'отгрузка к 12:00',now).due,undefined)
  assert.equal(parseFields(env,{},'через полчаса',now).due,now+1800000)
})
async function botFixture(t){
  const {call,env,auth}=await fixture(t)
  const {lead,m}=await auth()
  const answers=[]
  const actual=globalThis.fetch
  t.after(()=>{globalThis.fetch=actual})
  globalThis.fetch=async (url,options)=>{
    if(url.endsWith('/sendMessage')){
      answers.push(JSON.parse(options.body))
      return Response.json({ok:true,result:true})
    }
    if(url.endsWith('/getFile'))return Response.json({ok:true,result:{file_size:8,file_path:'voice/file_1.oga'}})
    if(url.endsWith('/file_1.oga'))return new Response('OggSdemo')
    if(url.includes('api.groq.com/openai/v1/models/'))return Response.json({ok:true})
    if(url.endsWith('/audio/transcriptions')&&options.body.get('language')==='ru')return Response.json({text:'Отгрузка по заказу 0037 завтра к 12:45'})
    throw Error('Unexpected request')
  }
  let seq=1
  const send=async(data,id=200,update=seq++,type='private')=>{
    const len=answers.length
    await call('telegram',{update_id:update,message:{from:{id},chat:{id,type},...(typeof data==='string'?{text:data}:data)}},'',200,{'x-telegram-bot-api-secret-token':env.TELEGRAM_SECRET})
    return answers.length>len?answers.at(-1).text:null
  }
  async function connect(){
    const {url}=await call('link',{},m)
    const key=new URL(url).searchParams.get('start')
    const result=await send('/start '+key)
    assert.match(result,/привязан/)
    assert.equal((await call('state',undefined,m)).me.linked,true)
    assert.match(await send('/start '+key,201),/недействительна/)
  }
  return {call,env,send,connect,m,lead}
}
test('private Telegram binding, follow-up, preview, confirm once, revoke',async t=>{
  const {call,send,connect,m,lead}=await botFixture(t)
  await call('telegram',{},'',403)
  assert.equal(await send('Паспорт',200,89,'group'),null)
  assert.match(await send('Паспорт'),/Привязать Telegram/)
  await connect()
  assert.match(await send('Нужен паспорт'),/номер документа/)
  assert.match(await send('00123'),/сроку/)
  assert.match(await send('завтра к 15:30'),/Паспорт № 00123/)
  assert.equal((await call('state',undefined,lead)).tasks.length,0)
  assert.match(await send('Да',200,100),/В очереди/)
  assert.equal(await send('Да',200,100),null)
  assert.match(await send('да'),/Нет готового/)
  assert.equal((await call('state',undefined,lead)).tasks.length,1)
  await send('Копия УПД завтра к 10:00')
  assert.match(await send('/cancel'),/отменён/)
  await call('unlink',{},m)
  assert.match(await send('Заявка'),/Привязать Telegram/)
})
test('voice fallback, private playback, version binding, edited fields',async t=>{
  const {call,send,connect,m,lead}=await botFixture(t)
  await connect()
  const voice={voice:{file_id:'test',duration:30,file_size:1000}}
  assert.match(await send(voice),/Разобрать голосовое/)
  assert.equal((await call('state',undefined,lead)).voice,false)
  await call('voice/audio',undefined,lead,409)
  const {version}=await call('voice/pending',undefined,m)
  await call('voice/audio',undefined,m,409,{'x-voice-version':'stale'})
  assert.equal(await call('voice/audio',undefined,m,200,{'x-voice-version':version}),'OggSdemo')
  await call('voice/transcribe',{version},m,503)
  const fields=await call('voice/parse',{version,text:'Паспорт 000001 завтра к 16'},m)
  assert.equal(fields.number,'000001')
  await call('action',{...job,...fields,voiceVersion:version},m)
  assert.equal((await call('state',undefined,m)).voice,false)
  await call('action',{...job,...fields,voiceVersion:version},m,409)
  assert.equal((await call('state',undefined,lead)).tasks.length,1)
})
test('server voice and encrypted settings using mocked provider',async t=>{
  const {env,call,send,connect,m,lead}=await botFixture(t)
  assert.equal((await call('state',undefined,m)).speech,false)
  const key='gsk_'+random(20)
  await call('admin',{type:'speech',key},m,403)
  const settings=await call('admin',{type:'speech',key},lead)
  assert(settings.speech)
  const state=await call('state',undefined,m)
  assert.equal(state.speech,true)
  assert(!JSON.stringify(state).includes(key))
  assert(!JSON.stringify(settings).includes(key))
  assert(!JSON.stringify(env.DB.prepare('SELECT * FROM speech').all()).includes(key))
  await connect()
  const voice={voice:{file_id:'test',duration:20,file_size:1000}}
  assert.match(await send(voice),/Отгрузка № 0037/)
  assert.match(await send('Добавить в очередь'),/В очереди/)
  assert.equal((await call('state',undefined,lead)).tasks[0].number,'0037')
  const transcript=await call('voice/transcribe',{mime:'audio/webm',audio:'YWJjZA=='},m)
  assert.match(transcript.text,/0037/)
  assert.equal((await call('admin',{type:'speech',key:''},lead)).speech,false)
  assert.equal((await call('state',undefined,m)).speech,false)
})
test('surname and exact full name share identity, limits, access and uniqueness',async t=>{
  const {call,create,open}=await fixture(t)
  const lead=await create()
  await open(lead)
  const full='Семёнов-Орлов Сергей'
  const login=name=>({name,password:pw})
  await call('register',login('И. Сергей'),'',400)
  await call('register',login(full))
  const {token}=await call('login',login('  СЕМЕНОВ-орлов  '))
  const {me}=await call('state',undefined,token)
  assert.equal(me.name,full)
  for(const name of ['Сергей','Семёнов','Орлов','Семёнов-Орлов С'])await call('login',login(name),'',401)
  await call('admin',{type:'create',role:'helper',...login('Семенов-Орлов Пётр')},lead,409)
  for(let i=0;i<9;i++)await call('login',{name:i%2?full:'семенов-орлов',password:'неверный'},'',401)
  await call('login',login(full),'',429)
  await call('admin',{type:'active',id:me.id,active:false},lead)
  await call('login',login('семенов-орлов'),'',401,{'cf-connecting-ip':'192.0.2.1'})
  await call('register',login('Семёнов-Орлов Олег'),'',409)
})
test('legacy records accept both word orders, preserve ownership and reject ambiguous matches',async t=>{
  const {call,auth,env}=await fixture(t)
  const {lead,m}=await auth()
  const old=(role,name)=>env.DB.prepare('UPDATE staff SET name=?,login=? WHERE role=?').bind(name,name.toLowerCase(),role).run()
  const login=(name,status=200,password=pw)=>call('login',{name,password},'',status)
  old('lead','Ирина Ветрова')
  old('manager','Иванов Иван Петрович')
  const {token}=await login('ветрова')
  assert.equal((await call('state',undefined,token)).me.id,(await call('state',undefined,lead)).me.id)
  await login('Ирина',401)
  await login('Иванов')
  await login('Петрович',401)
  await call('register',{name:'Ветрова Анна',password:pw},'',409)
  old('manager','Анна Сергеевна Ветрова')
  await login('Ветрова',401)
  await login('  АННА  сергеевна Ветрова ')
  await login('Ирина Ветрова')
  for(const name of ['Марина Ким','Галина Даль','Екатерина Белых']){
    old('manager',name)
    const [first,last]=name.split(' ')
    await login(last)
    await login(first,401)
  }
  old('manager','Олег Ким')
  await login('Олег',401,'неверный')
  await login('Ким')
  await login('Олег',401)
  await login('Олег Ким')
  assert.equal((await call('state',undefined,m)).me.name,'Олег Ким')
})
test('concurrent registrations cannot claim the same surname',async t=>{
  const {create,env,open}=await fixture(t)
  await open(await create())
  const attempt=name=>handle(new Request('https://queue.test/api/register',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({name,password:pw})}),env,{})
  const results=await Promise.all(['Ёлкин Антон','ЕЛКИН Пётр'].map(attempt))
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
})

test('company boundaries, spoken hours, quoted names and missing fields',()=>{
  const now=Date.parse('2026-03-08T05:00:00Z')
  const parse=s=>parseFields({},{},s,now)
  for(const [input,company,action,number,time] of [
    ['Подготовь паспорт для ООО „Вектор“ по заказу 00123 завтра к 15:30','ООО «Вектор»','Подготовь паспорт','00123','15:30'],
    ['Сделай копию УПД на компанию ООО Ромашка к 15 часам по счёту номер 123-42','ООО Ромашка','Сделай копию УПД','123-42','15:00'],
    ['Заказ 232 для ООО Восток, нужно отправить паспорт к 15.30','ООО Восток','нужно отправить паспорт','232','15:30'],
    ['Подготовь для компании ПромСнаб коммерческое предложение по заказу 123 завтра к 16','ПромСнаб','Подготовь коммерческое предложение','123','16:00'],
    ['Паспорт для ИП Петров Иван к 17 без номера','ИП Петров Иван','Паспорт','Без номера','17:00'],
    ['Отправь договор на компанию АО "Север-Юг" № АБ-003 завтра к 12','АО «Север-Юг»','Отправь договор','АБ-003','12:00'],
    ['УПД для ПАО «Ёлка 21» номер 002 к 14','ПАО «Ёлка 21»','УПД','002','14:00']
  ]){
    const d=parse(input)
    assert.deepEqual([d.company,d.action,d.number,localDue({},d.due).slice(13,18)],[company,action,number,time],input)
  }
  const partial=parse('Паспорт завтра, примечание: проверить печать')
  assert.equal(partial.action,'Паспорт')
  assert.equal(partial.note,'проверить печать')
  assert.equal(partial.company,undefined)
  assert.equal(partial.number,undefined)
  assert.equal(partial.due,undefined)
})
test('parse never mutates queue, explicit create saves corrected values and rejects invalid sizes',async t=>{
  const {call,auth}=await fixture(t)
  const {m}=await auth()
  const fields=await call('voice/parse',{text:'Подготовь паспорт для ООО «Вектор» по заказу 003 завтра к 16'},m)
  assert.equal((await call('state',undefined,m)).tasks.length,0)
  for(const bad of [{company:'а'.repeat(161)},{action:'а'.repeat(241)},{company:9}])await call('action',{...job,...fields,...bad},m,400)
  const action={...job,...fields,number:'004',action:'Выдать паспорт'}
  await call('action',action,m)
  await call('action',action,m,409)
  const {tasks}=await call('state',undefined,m)
  assert.equal(tasks.length,1)
  assert.equal(tasks[0].company,'ООО «Вектор»')
  assert.equal(tasks[0].action,'Выдать паспорт')
  assert.equal(tasks[0].number,'004')
})
