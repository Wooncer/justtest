import test from 'node:test'
import assert from 'node:assert/strict'
import {buildPages} from '../scripts/build-pages.mjs'
import {readFile,readdir} from 'node:fs/promises'
import {handle} from '../server/router.js'
import {database} from '../scripts/local-db.mjs'

const origin='https://wooncer.github.io'
const host='https://esqpom-queue.katerisha.chatgpt.site'
const allow='access-control-allow-origin'
const request=(path,method='GET',headers={},env={},body)=>handle(new Request(host+path,{
  headers:{origin,'sec-fetch-site':'cross-site',...headers},method,body
}),env,{})
const options=(path,method,requested='',extra={})=>request(path,'OPTIONS',{
  'Access-Control-Request-Method':method,
  'Access-Control-Request-Headers':requested,...extra
})

test('Pages CORS allows only exact origin, expected request headers and methods',async()=>{
  for(const method of ['GET','POST']){
    const r=await options('/api/action',method,'authorization, Content-Type, X-Voice-Version')
    assert.equal(r.status,204)
    assert.equal(r.headers.get(allow),origin)
    assert.equal(r.headers.get('access-control-allow-methods'),'GET, POST')
    assert.equal(r.headers.get('access-control-allow-headers'),'Authorization, Content-Type, X-Voice-Version')
    assert.match(r.headers.get('vary'),/Origin.*Access-Control-Request-Method.*Access-Control-Request-Headers/i)
    assert(!r.headers.has('access-control-allow-credentials'))
  }
  for(const args of [
    ['/api/setup','POST'],['/api/telegram','POST'],['/api/config','DELETE'],
    ['/api/state','GET','X-Other'],['/api/state','GET','Authorization',{origin:origin+'.example'}],
    ['/api/state','GET','',{origin:'null'}],['/speech-assets/model','POST'],
    ['/speech-assets/model','GET','authorization']
  ]){
    const r=await options(...args)
    assert.equal(r.status,403)
    assert(!r.headers.has(allow))
  }
})
test('Pages JSON success and auth errors are readable, cross-origin setup and unknown origins denied',async t=>{
  const DB=database()
  t.after(()=>DB.close())
  for(const [path,status] of [['/api/config',200],['/api/state',401],['/api/voice/audio',401]]){
    const r=await request(path,'GET',{},{DB})
    assert.equal(r.status,status)
    assert.equal(r.headers.get(allow),origin)
    assert.match(r.headers.get('vary'),/Origin/)
    assert(!r.headers.has('access-control-allow-credentials'))
    if(path==='/api/config')assert.equal((await r.json()).registration,false)
  }
  const registration=await request('/api/register','POST',{'content-type':'application/json'},{DB},JSON.stringify({name:'Демо Менеджер',password:'тестовый образец'}))
  assert.equal(registration.status,403)
  assert.equal(registration.headers.get(allow),origin)
  for(const r of [
    await request('/api/setup','POST'),await request('/api/telegram','POST'),
    await request('/api/config','GET',{origin:origin+'.example'}),
    await request('/api/config','GET',{origin:host})
  ]){
    assert.equal(r.status,403)
    assert(!r.headers.has(allow))
  }
})
test('public speech assets accept anonymous Pages GET with no application token',async t=>{
  const original=globalThis.fetch
  t.after(()=>globalThis.fetch=original)
  globalThis.fetch=async(url,init)=>{
    assert.equal(init.credentials,'omit')
    assert.equal(init.headers,undefined)
    return new Response('{}')
  }
  const path='/speech-assets/Xenova/whisper-tiny/config.json'
  const r=await request(path)
  assert.equal(r.status,200)
  assert.equal(r.headers.get(allow),origin)
  assert.equal((await options(path,'GET')).status,204)
  assert.equal((await request(path,'GET',{origin:'https://example.com'})).headers.get(allow),null)
})
test('static build uses only public assets, pinned API and session namespace, ignores setup and offers retry',async t=>{
  const folder='dist/pages/app/'
  await buildPages()
  const files=await readdir(folder)
  assert.deepEqual(files.sort(),[...await readdir('web'),'local.html','local-app.js','local.js','parse.js','time.js','model.js'].sort())
  const read=()=>Promise.all(files.map(name=>readFile(folder+name,'utf8')))
  const first=await read()
  await buildPages()
  assert.deepEqual(await read(),first)
  const html=first[files.indexOf('index.html')]
  assert(html.includes('Content-Security-Policy'))
  assert(html.indexOf('Content-Security-Policy')<html.indexOf('<script'))
  assert(html.includes('connect-src '+host))
  assert(!/<iframe|http-equiv="refresh"|(?:src|href)="\//i.test(html))
  const replaced=[],calls=[],keys=[],nodes={}
  const element=key=>nodes[key]??={cloneNode(){},prepend(){},insertAdjacentHTML(_,html){this.innerHTML+=html},querySelector:key=>key==='form'?null:element(key)}
  const globals={
    document:{querySelector:element},
    location:{pathname:'/justtest/esqpom-bot/app/',search:'?api=bad',hash:'#setup=ignored&api=bad'},
    history:{replaceState(...args){replaced.push(args[2])}},
    sessionStorage:{getItem(key){keys.push(key)}},
    fetch:async(url,init)=>{calls.push({url,init});throw Error('offline')}
  }
  for(const [name,value] of Object.entries(globals)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{configurable:true,value})
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name])
  }
  const {account,setup}=await import('../dist/pages/app/account.js')
  assert.equal(setup,false)
  assert.deepEqual(keys,['dispatcher.justtest.esqpom.session'])
  assert.deepEqual(replaced,['/justtest/esqpom-bot/app/?api=bad'])
  const client=account({})
  await client.start()
  assert.match(nodes['#entry'].innerHTML,/Работа с поручениями/)
  assert.match(nodes['#entry'].innerHTML,/Подключиться к общей очереди/)
  assert.doesNotMatch(nodes['#entry'].innerHTML,/offline|role="alert"/)
  assert.match(nodes['#entry'].innerHTML,/Попробовать на этом устройстве/)
  await nodes.button.onclick()
  await assert.rejects(client.request('/api/setup',{}))
  await assert.rejects(client.request('//other.example/'))
  assert.equal(calls.length,2)
  for(const {url,init} of calls){
    assert.equal(url,host+'/api/config')
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
  }
})
test('opt-in local queue persists separately, parses and confirms offline, rejects cloud features',async t=>{
  await buildPages()
  const html=await readFile('dist/pages/app/local.html','utf8')
  assert.match(html,/connect-src 'none'/)
  assert.match(html,/Демо · Локальная очередь/)
  assert.match(html,/Ко входу/)
  assert.doesNotMatch(html,/telegram.org|account.js/)
  const data=new Map()
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>data.get(key),setItem:(k,v)=>data.set(k,v)}})
  t.after(()=>old?Object.defineProperty(globalThis,'localStorage',old):delete globalThis.localStorage)
  const {account}=await import('../dist/pages/app/local.js')
  const {request}=account({})
  const state=await request('/api/state')
  assert.equal(state.me.role,'lead')
  assert.equal(state.localOnly,true)
  assert.equal(state.speech,false)
  const draft=await request('/api/voice/parse',{text:'Подготовь паспорт для ООО «Пример» номер 007 завтра к 15'})
  assert.equal(draft.number,'007')
  assert.equal(data.size,0)
  const action={...draft,type:'create',rev:state.rev}
  await request('/api/action',action)
  await assert.rejects(request('/api/action',action))
  await assert.rejects(request('/api/voice/transcribe',{}))
  assert.deepEqual([...data.keys()],['dispatcher.justtest.esqpom.local.v1'])
  const persisted=await account({}).request('/api/state')
  assert.equal(persisted.tasks.length,state.tasks.length+1)
  assert(persisted.tasks.some(t=>t.number==='007'))
})
test('local profile offers a same-directory return to Pages and toggles dark mode',async t=>{
  await buildPages()
  const {account}=await import('../dist/pages/app/local.js')
  const theme={mode:'auto',choose(value){this.mode=value}}
  const old=globalThis.window
  globalThis.window={dispatcherTheme:theme}
  t.after(()=>{if(old)globalThis.window=old;else delete globalThis.window})
  const buttons=['auto','light','dark'].map(mode=>({dataset:{mode},setAttribute(k,v){this[k]=v}}))
  let html
  const local=account({show:(_,body)=>html=body,modal:{querySelectorAll:()=>buttons}})
  local.profile()
  assert.equal(buttons[0]['aria-pressed'],true)
  buttons[2].onclick()
  assert.equal(theme.mode,'dark')
  assert.equal(buttons[2]['aria-pressed'],true)
  assert.equal(buttons[0]['aria-pressed'],false)
  const base=origin+'/justtest/esqpom-bot/app/'
  const href=html.match(/href="([^"]+)"/)[1]
  assert.equal(new URL(href,base+'local.html').href,base+'index.html')
})
