import test from 'node:test'
import assert from 'node:assert/strict'
import {openVoice} from '../web/voice.js'

function setup(t,local,cloud=false){
  const elements=new Map()
  function element(selector){
    if(!elements.has(selector))elements.set(selector,{value:'',pause(){},focus(){this.focused=true}})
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
  openVoice({local,cloud,request,create:(fields,version)=>drafts.push({fields,version})})
  return {dialog,element,requests,drafts}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('Telegram voice preserves version and presents corrected transcript for independent confirmation',async t=>{
  const {dialog,element,requests,drafts}=setup(t,false,true)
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

test('missing server configuration hides cloud upload, keyboard opens without a network request',async t=>{
  const {element,requests}=setup(t,true)
  assert.equal(element('#cloudSpeech').hidden,true)
  assert.equal(element('#transcribe').onclick,undefined)
  element('#dictate').onclick()
  assert.equal(element('textarea').focused,true)
  assert.match(element('#voiceStatus').textContent,/клавиатуре/)
  assert.equal(requests.length,0)
})
test('native Russian dictation keeps prior input and requests review',async t=>{
  let recognizer
  globalThis.webkitSpeechRecognition=class {
    start(){recognizer=this}
    stop(){this.onend()}
    abort(){}
  }
  t.after(()=>delete globalThis.webkitSpeechRecognition)
  const {element,requests}=setup(t,true)
  element('textarea').value='Паспорт'
  element('#dictate').onclick()
  assert.equal(recognizer.lang,'ru-RU')
  recognizer.onresult({results:[[{transcript:'по заказу 003'}]]})
  recognizer.onresult({results:[[{transcript:'по заказу 0034 завтра к 13'}]]})
  element('#dictate').onclick()
  await tick()
  assert.equal(element('textarea').value,'Паспорт по заказу 0034 завтра к 13')
  assert.equal(element('textarea').readOnly,false)
  assert.equal(requests.length,0)
})
test('denied browser dictation keeps text editable and offers keyboard',async t=>{
  globalThis.SpeechRecognition=class {
    start(){this.onerror({error:'not-allowed'})}
    abort(){}
  }
  t.after(()=>delete globalThis.SpeechRecognition)
  const {element}=setup(t,true)
  element('textarea').value='Не потерять'
  element('#dictate').onclick()
  await tick()
  assert.match(element('#voiceError').textContent,/клавиатуре/)
  assert.equal(element('textarea').readOnly,false)
  assert.equal(element('textarea').value,'Не потерять')
  element('#dictate').onclick()
  assert.equal(element('textarea').focused,true)
})
test('model failure and cancellation do not discard the recording or freeze the editor',async t=>{
  const {element,requests}=setup(t,true)
  let worker
  globalThis.Worker=class {
    constructor(){worker=this}
    postMessage(){}
    terminate(){this.stopped=true}
  }
  const offline=class {
    decodeAudioData(){return {duration:1}}
    startRendering(){return {getChannelData:()=>new Float32Array(2)}}
    createBufferSource(){return {connect(){},start(){}}}
  }
  globalThis.window={OfflineAudioContext:offline}
  t.after(()=>{delete globalThis.window;delete globalThis.Worker})
  element('#recordFile').onchange({target:{files:[new Blob(['audio'])]}})
  await tick()
  element('#download').onclick()
  await tick()
  worker.onmessage({data:{error:'model'}})
  await tick()
  assert.equal(worker.stopped,true)
  assert.match(element('#voiceError').textContent,/скачать модель/)
  assert.equal(element('audio').hidden,false)
  assert.equal(element('textarea').readOnly,false)
  element('#download').onclick()
  await tick()
  element('#stopModel').onclick()
  await tick()
  assert.equal(worker.stopped,true)
  assert.equal(element('textarea').readOnly,false)
  assert.equal(requests.length,0)
})
