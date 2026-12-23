import {database} from './local-db.mjs'
import {random,digest} from '../server/util.js'
import app from '../dist/server/index.js'
import assert from 'node:assert/strict'
const setup=random(), env={DB:database(),OWNER_SETUP_HASH:await digest(setup),PASSWORD_PEPPER:random(),SPEECH_MASTER:random(),TELEGRAM_SECRET:random(),BOT_TOKEN:'example'}
async function call(path,b,auth){
 const url='https://queue.test'
 const r=await app.fetch(new Request(url+path,{method:b?'POST':'GET',headers:{origin:url,'content-type':'application/json',authorization:auth?'Bearer '+auth:''},body:b?JSON.stringify(b):undefined}),env)
 assert.equal(r.status,200,path)
 return path.startsWith('/api/')?r.json():r.text()
}
assert.equal((await call('/api/config')).ready,false)
assert.match(await call('/'),/Поручения/)
assert.match(await call('/deployment.js'),/apiOrigin=''/)
for(const f of ['style.css','theme.js','tasks.js','app.js','account.js','speech-worker.js','speech-cache.js','speech-client.js','voice.js','recorder.js','review.js'])assert((await call('/'+f)).length>200)
const {token}=await call('/api/setup',{key:setup,name:'Проверка Входа',password:random()})
const member={name:'Демо Менеджер',password:random()}
assert.equal((await call('/api/config')).registration,false)
await call('/api/admin',{type:'create',role:'manager',...member},token)
const {token:m}=await call('/api/login',member)
await call('/api/action',{type:'create',rev:0,number:'001',category:'Паспорт',note:'Тест',due:Date.now()+100000},m)
assert.equal((await call('/api/state',null,token)).tasks[0].number,'001')
assert.equal((await call('/api/admin',null,token)).users.length,2)
assert.equal((await call('/api/voice/parse',{text:'Паспорт по заказу 007 завтра к 12'},m)).number,'007')
console.log('Bundle, closed registration, login, queue, admin, parsing and assets OK')
env.DB.close()
