import test from 'node:test'
import assert from 'node:assert/strict'

// The transport can be exercised without a browser or a live server.
function fixture(t,hash,stored=''){
  const elements=new Map()
  function element(selector){
    if(!elements.has(selector))elements.set(selector,{
      cloneNode(){return {}},prepend(){},replaceChildren(){},
      querySelector:element,isConnected:false,
    })
    return elements.get(selector)
  }
  const replaced=[]
  const calls=[]
  let respond=()=>Response.json({})
  const globals={
    location:{hash,pathname:'/queue/',search:''},
    history:{replaceState(...args){replaced.push(args[2])}},
    sessionStorage:{getItem(){return stored},removeItem(){stored=''}},
    document:{querySelector:element},
    fetch:async(path,options)=>{calls.push({path,options});return respond(path)}
  }
  for(const [k,v] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,k)
    Object.defineProperty(globalThis,k,{configurable:true,value:v})
    t.after(()=>{if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k]})
  }
  return {calls,replaced,element,stored:()=>stored,reply:fn=>{respond=fn}}
}

test('setup clears the fragment before config and ignores an earlier session',async t=>{
  const f=fixture(t,'#setup=fixture','previous')
  const {account,setup}=await import('../web/account.js?setup')
  assert.equal(setup,true)
  assert.deepEqual(f.replaced,['/queue/'])
  f.reply(()=>Response.json({ready:false,registration:false}))
  await account({}).start()
  assert.equal(f.calls[0].path,'/api/config')
  assert.equal(f.calls[0].options.headers.Authorization,undefined)
  assert.match(f.element('#entry').innerHTML,/Настройка руководителя/)
  assert.doesNotMatch(f.element('#entry').innerHTML,/fixture/)
})

test('session transport preserves JSON, returns audio and never retries a conflict',async t=>{
  const f=fixture(t,'','fixture')
  const {account}=await import('../web/account.js?transport')
  let cleared=false
  const {request}=account({clear(){cleared=true}})
  f.reply(()=>new Response('audio',{headers:{'Content-Type':'audio/ogg'}}))
  const blob=await request('/api/voice/audio',undefined,'draft-2')
  assert.equal(f.calls[0].options.headers['X-Voice-Version'],'draft-2')
  assert.equal(blob.type,'audio/ogg')
  assert.equal(f.calls[0].options.method,'GET')
  assert.equal(f.calls[0].options.headers.Authorization,'Bearer fixture')
  const action={type:'create',number:'00012',rev:1}
  f.reply(()=>Response.json({error:'Конфликт'},{status:409}))
  await assert.rejects(request('/api/action',action),{status:409,message:'Конфликт'})
  assert.equal(f.calls.length,2)
  assert.equal(f.calls[1].options.method,'POST')
  assert.deepEqual(JSON.parse(f.calls[1].options.body),action)
  f.reply(path=>path==='/api/config'?Response.json({ready:true}):Response.json({error:'Вход'},{status:401}))
  await assert.rejects(request('/api/state'),/Сеанс завершён/)
  assert.equal(f.stored(),'')
  assert.ok(cleared)
  assert.match(f.element('#entry').innerHTML,/Войти/)
})

test('login asks for surname and supports password reveal, signup previews the login',async t=>{
  const f=fixture(t,'')
  const {account}=await import('../web/account.js?login')
  f.reply(()=>Response.json({ready:true,registration:true}))
  await account({}).start()
  const html=f.element('#entry').innerHTML
  assert.match(html,/Фамилия/)
  assert.match(html,/autocomplete="username"/)
  assert.match(html,/autocomplete="current-password"/)
  const reveal=f.element('[data-reveal]'),password=f.element('[name=password]')
  reveal.setAttribute=(k,v)=>{reveal[k]=v}
  password.type='password'
  reveal.onclick()
  assert.equal(password.type,'text')
  assert.equal(reveal['aria-label'],'Скрыть пароль')
  reveal.onclick()
  assert.equal(password.type,'password')
  f.element('.toggle').onclick()
  const name=f.element('[name=name]')
  name.value='  Ёлкин-Орлов  Пётр'
  name.oninput()
  assert.match(f.element('[data-surname]').textContent,/«Ёлкин-Орлов»/)
})
