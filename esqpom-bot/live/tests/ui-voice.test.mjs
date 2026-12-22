import test from 'node:test'
import assert from 'node:assert/strict'
import {openVoice} from '../web/voice.js'

function setup(t,local){
  const elements=new Map()
  function element(selector){
    if(!elements.has(selector))elements.set(selector,{value:'',pause(){}})
    return elements.get(selector)
  }
  const dialog={
    setAttribute(){},querySelector:element,querySelectorAll:()=>[],
    showModal(){this.open=true},close(){this.open=false;this.onclose()},remove(){}
  }
  globalThis.document={addEventListener(){},removeEventListener(){},createElement:()=>dialog,getElementById:()=>null,body:{append(){}}}
  t.after(()=>delete globalThis.document)
  const requests=[],drafts=[]
  async function request(path,body,version){
    requests.push({path,body,version})
    if(path.endsWith('/pending'))return {version:'test-ver'}
    if(path.endsWith('/audio'))return new Blob(['sample'],{type:'audio/ogg'})
    if(path.endsWith('/transcribe'))return {text:'Голос'}
    if(path.endsWith('/parse'))return {number:'00042'}
    assert.fail('Unexpected mutation')
  }
  openVoice({local,request,create:(fields,version)=>drafts.push({fields,version})})
  return {dialog,element,requests,drafts}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('Telegram voice preserves version and presents corrected transcript for independent confirmation',async t=>{
  const {dialog,element,requests,drafts}=setup(t,false)
  await tick()
  assert.equal(requests[1].version,'test-ver')
  element('#transcribe').onclick()
  await tick()
  assert.deepEqual(requests[2].body,{version:'test-ver'})
  assert.equal(element('textarea').value,'Голос')
  assert.equal(drafts.length,0)
  element('textarea').value='Исправленный текст'
  element('form').onsubmit({preventDefault(){}})
  await tick()
  assert.deepEqual(requests[3].body,{version:'test-ver',text:'Исправленный текст'})
  assert.deepEqual(drafts,[{fields:{number:'00042'},version:'test-ver'}])
  assert.equal(dialog.open,false)
  assert.ok(requests.every(r=>r.path.startsWith('/api/voice/')))
})

test('local oversize file stays in browser and manual input still works',async t=>{
  const {element,requests,drafts}=setup(t,true)
  element('#recordFile').onchange({target:{files:[{size:4194305}]}})
  await tick()
  assert.match(element('#voiceError').textContent,/4 МБ/)
  assert.equal(requests.length,0)
  element('textarea').value='Текст'
  element('form').onsubmit({preventDefault(){}})
  await tick()
  assert.equal(drafts[0].version,undefined)
  assert.equal(requests[0].path,'/api/voice/parse')
})
