import test from 'node:test'
import assert from 'node:assert/strict'
import {openVoice} from '../web/voice.js'

function setup(t,local,cloud=false,custom){
  const elements=new Map()
  function element(selector){
    if(!elements.has(selector))elements.set(selector,{value:'',readOnly:false,children:[{style:{}},{style:{}}],pause(){},focus(){this.focused=true}})
    return elements.get(selector)
  }
  const dialog={
    setAttribute(){},querySelector:element,querySelectorAll:()=>[],
    showModal(){this.open=true},close(){this.open=false;this.onclose()},remove(){}
  }
  globalThis.document={addEventListener(k,f){this[k]=f},removeEventListener(k){delete this[k]},createElement:()=>dialog,getElementById:()=>null,body:{append(){}}}
  t.after(()=>{if(dialog.open)dialog.close();delete globalThis.document})
  const requests=[],drafts=[]
  async function request(path,body,version,signal){
    requests.push({path,body,version,signal})
    if(custom)return custom(path,body,signal)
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

test('Telegram voice preserves version and goes straight to review without recording',async t=>{
  const {dialog,element,requests,drafts}=setup(t,false,true)
  await tick()
  assert.equal(requests[1].version,'test-ver')
  element('#sendVoice').onclick()
  await tick()
  assert.deepEqual(requests[2].body,{version:'test-ver'})
  assert.equal(element('textarea').value,'Голос')
  assert.deepEqual(requests[3].body,{version:'test-ver',text:'Голос'})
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
  assert.equal(element('#speechOptions').hidden,true)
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
    postMessage({id}){this.id=id}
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
  worker.onmessage({data:{id:worker.id,error:'model'}})
  await tick()
  assert.equal(worker.stopped,true)
  assert.match(element('#voiceError').textContent,/скачать модель/)
  assert.equal(element('audio').hidden,false)
  assert.equal(element('textarea').readOnly,false)
  element('#download').onclick()
  await tick()
  const cancelled=worker,late=worker.onmessage
  element('#stopModel').onclick()
  await tick()
  assert.equal(cancelled.stopped,true)
  assert.equal(element('textarea').readOnly,false)
  element('#download').onclick()
  await tick()
  late({data:{id:cancelled.id,text:'Устаревший текст'}})
  await tick()
  assert.equal(element('textarea').value,'')
  assert.notEqual(worker.id,cancelled.id)
  assert.equal(requests.length,0)
  element('#stopModel').onclick()
})

function microphone(t){
  const mic={starts:0,stops:0,asks:0}
  mic.permission=Promise.withResolvers()
  mic.allow=()=>mic.permission.resolve({getTracks:()=>[{stop(){mic.stops++}}]})
  navigator.mediaDevices={getUserMedia(){
    mic.asks++
    return mic.permission.promise
  }}
  globalThis.MediaRecorder=class {
    static isTypeSupported(mime){return mime==='audio/mp4'}
    constructor(stream,{mimeType}){this.mimeType=mimeType;mic.recorder=this}
    start(){mic.starts++;this.state='recording'}
    stop(){
      this.state='inactive'
      queueMicrotask(()=>{
        this.ondataavailable?.({data:new Blob(['last'])})
        this.onstop?.()
      })
    }
  }
  globalThis.FileReader=class {
    async readAsDataURL(file){
      this.result='audio:base64,'+btoa(await file.text())
      this.onload()
    }
  }
  t.after(()=>{
    delete navigator.mediaDevices
    delete globalThis.MediaRecorder
    delete globalThis.FileReader
    delete globalThis.window
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  return mic
}
test('tap requests permission synchronously, WebKit analyser measures levels, live send awaits final chunk once',async t=>{
  const mic=microphone(t)
  let draw,closed=false
  globalThis.requestAnimationFrame=fn=>{draw=fn;return 1}
  globalThis.cancelAnimationFrame=()=>{draw=null}
  globalThis.window={webkitAudioContext:class {
    state='running'
    async resume(){}
    async close(){closed=true}
    createMediaStreamSource(){return {connect(){},disconnect(){}}}
    createAnalyser(){return {getByteTimeDomainData(array){array.fill(144)}}}
  }}
  const {element,requests,drafts}=setup(t,true,true)
  assert.equal(mic.asks,1)
  assert.equal(mic.starts,0)
  mic.allow()
  await tick()
  assert.equal(mic.starts,1)
  assert.equal(element('#elapsed').textContent,'00:00')
  draw(1000)
  assert.equal(element('#wave').children.at(-1).style.height,'76%')
  mic.recorder.ondataavailable({data:new Blob(['first'])})
  element('#sendVoice').onclick()
  element('#sendVoice').onclick()
  assert.equal(requests.length,0)
  await tick()
  assert.equal(mic.stops,1)
  assert.equal(closed,true)
  assert.equal(draw,null)
  assert.deepEqual(requests.map(r=>r.path),['/api/voice/transcribe','/api/voice/parse'])
  assert.deepEqual(requests[0].body,{audio:btoa('firstlast'),mime:'audio/mp4'})
  assert.equal(drafts.length,1)
})
test('late permission after close never starts capture',async t=>{
  const mic=microphone(t)
  const {dialog}=setup(t,true)
  dialog.close()
  mic.allow()
  await tick()
  assert.equal(mic.starts,0)
  assert.equal(mic.stops,1)
})
test('denied permission offers file and manual entry without a request',async t=>{
  const mic=microphone(t)
  const {element,requests}=setup(t,true)
  mic.permission.reject(Error())
  await tick()
  assert.match(element('#voiceError').textContent,/Нет доступа/)
  assert.equal(element('#manual').open,true)
  assert.equal(requests.length,0)
})
test('opening manual options stops, restart releases the old take, discard never sends',async t=>{
  const mic=microphone(t)
  const {element,requests}=setup(t,true,true)
  mic.allow()
  await tick()
  element('#manual').open=true
  element('#manual').ontoggle()
  await tick()
  assert.equal(element('#manual').open,true)
  assert.equal(element('audio').hidden,false)
  element('#again').onclick()
  await tick()
  element('#discard').onclick()
  await tick()
  assert.equal(mic.stops,2)
  assert.equal(requests.length,0)
})
test('background during stop prevents automatic upload, cancel ignores late provider result',async t=>{
  const mic=microphone(t)
  const result=Promise.withResolvers()
  const {element,requests,drafts}=setup(t,true,true,()=>result.promise)
  mic.allow()
  await tick()
  element('#sendVoice').onclick()
  document.hidden=true
  document.visibilitychange()
  await tick()
  assert.equal(requests.length,0)
  document.hidden=false
  element('#sendVoice').onclick()
  await tick()
  assert.equal(requests.length,1)
  element('#stopModel').onclick()
  assert.equal(requests[0].signal.aborted,true)
  result.resolve({text:'Готово'})
  await tick()
  assert.equal(requests.length,1)
  assert.equal(drafts.length,0)
  assert.equal(element('audio').hidden,false)
})
test('stop, listen and send through local Whisper without sending audio',async t=>{
  const mic=microphone(t)
  globalThis.window={webkitOfflineAudioContext:class {
    decodeAudioData(){return {duration:1}}
    startRendering(){return {getChannelData:()=>new Float32Array(32)}}
    createBufferSource(){return {connect(){},start(){}}}
  }}
  globalThis.Worker=class {
    postMessage({id}){this.onmessage({data:{id,text:'Паспорт завтра'}})}
    terminate(){}
  }
  t.after(()=>delete globalThis.Worker)
  const {element,requests,drafts}=setup(t,true)
  mic.allow()
  await tick()
  element('#stopTake').onclick()
  await tick()
  assert.equal(element('audio').hidden,false)
  assert.equal(requests.length,0)
  element('#sendVoice').onclick()
  await tick()
  assert.deepEqual(requests.map(r=>r.path),['/api/voice/parse'])
  assert.equal(requests[0].body.text,'Паспорт завтра')
  assert.equal(drafts.length,1)
})
