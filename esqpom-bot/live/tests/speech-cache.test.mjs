import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import {speechEngine,speechFetch,whisperRevision} from '../web/speech-cache.js'

const origin='https://wooncer.github.io'
const proxy='https://queue.test/speech-assets/'
const model='Xenova/whisper-tiny/'
const remote='https://huggingface.co/'+model+'resolve/'+whisperRevision+'/'
const type=name=>name.endsWith('.json')?'application/json':name.endsWith('.wasm')?'application/wasm':'application/octet-stream'
const config=model+'config.json'
const weights=model+'onnx/encoder_model_quantized.onnx'
const runtime='ort-wasm-simd.wasm'
const asset=url=>new Response(url.endsWith('.json')?'{}':'asset',{headers:{'Content-Type':type(url)}})

function storage(){
  const files=new Map()
  return {files,async open(name){
    assert(name.includes(whisperRevision))
    return {match:key=>files.get(key)?.clone(),async put(key,response){
      files.set(key,new Response(await response.arrayBuffer(),{headers:response.headers}))
    }}
  }}
}
function idb(){
  const files=new Map()
  const db={transaction:()=>{
    const tx={objectStore:()=>({
      get(key){
        const request={}
        queueMicrotask(()=>{request.result=files.get(key);request.onsuccess()})
        return request
      },
      put(value,key){queueMicrotask(()=>{files.set(key,value);tx.oncomplete()})}
    })}
    return tx
  }}
  return {open(){
    const req={result:db}
    queueMicrotask(()=>req.onsuccess())
    return req
  }}
}

test('speech worker reuses the recognizer and a fresh worker reads the same fixed files from disk',async()=>{
  const script=(await readFile(new URL('../web/speech-worker.js',import.meta.url),'utf8'))
    .replace(/^import .*$/gm,'').replace(/await import\(/g,'await load(')
  const caches=storage(),requests=[]
  let opens=0
  function worker(name){
    const messages=[]
    const self={location:{href:origin+'/justtest/esqpom-bot/app/speech-worker.js'},name,caches,
      async fetch(url,options){requests.push(url);assert.equal(options.credentials,'omit');return asset(url)},
      postMessage(message){messages.push(message)}}
    const apiOrigin=new URL(proxy).origin
    const load=async engine=>({env:{backends:{onnx:{wasm:{}}}},async pipeline(_,modelId,options){
      opens++
      assert.equal(options.revision,whisperRevision)
      assert.equal(modelId,model.slice(0,-1))
      const directory=engine.startsWith(proxy)?proxy+model:remote
      const wasmRoot=engine.startsWith(proxy)?proxy:speechEngine
      for(const path of [directory+'config.json',directory+'onnx/encoder_model_quantized.onnx',wasmRoot+runtime]){
        const response=await self.fetch(path)
        assert.equal(response.status,200)
        await response.arrayBuffer()
      }
      return (samples,options)=>{
        assert.equal(options.language,'russian')
        return {text:'Запись '+samples[0]}
      }
    }})
    runInNewContext(script,{self,URL,apiOrigin,speechEngine,whisperRevision,speechFetch,load})
    return async id=>{
      messages.length=0
      await self.onmessage({data:{id,samples:new Float32Array([id])}})
      assert(messages.every(message=>message.id===id))
      assert.equal(messages.at(-1).text,'Запись '+id)
      return messages.map(message=>message.stage).filter(Boolean)
    }
  }
  const recognize=worker('whisper')
  assert((await recognize(1)).includes('download'))
  assert.deepEqual(requests,[proxy+config,proxy+weights,proxy+runtime])
  assert.deepEqual(await recognize(2),['recognition'])
  assert.equal(opens,1)
  assert.deepEqual(await worker('local-demo')(3),['engine','model','recognition'])
  assert.deepEqual(await worker('whisper')(4),['engine','model','recognition'])
  assert.equal(opens,3)
  assert.equal(requests.length,3)
  assert.equal(caches.files.size,3)
})

test('cache falls back to IndexedDB or network when storage is denied',async()=>{
  const requests=[]
  const scope={location:{href:origin},get caches(){throw Error('Storage disabled')},indexedDB:idb(),
    async fetch(url){requests.push(url);return asset(url)}}
  const create=()=>speechFetch(scope,proxy,()=>{})
  assert.equal(await (await create()(remote+'config.json')).text(),'{}')
  assert.equal(await (await create()(proxy+config)).text(),'{}')
  assert.equal(requests.length,1)
  scope.indexedDB={open(){throw Error('Storage disabled')}}
  assert.equal(await (await create()(proxy+config)).text(),'{}')
  assert.equal(requests.length,2)
  const broken={...Object.getOwnPropertyDescriptors(scope),caches:{value:{open:async()=>({
    match(){throw Error('Unavailable')},put(){throw Error('Quota exceeded')}
  })}}}
  const brokenScope=Object.create(null,broken)
  assert.equal(await (await speechFetch(brokenScope,proxy,()=>{})(proxy+config)).text(),'{}')
  assert.equal(requests.length,3)
})

test('only successful pinned public assets enter the cache',async()=>{
  const caches=storage(),requests=[],stages=[]
  const replies=[new Response('not ready',{status:503}),new Response('<html>login</html>'),
    asset(proxy+config),new Response('{}'),new Response('{}'),new Response('{}'),new Response('{}')]
  const scope={location:{href:origin},caches,async fetch(url,options){requests.push([url,options]);return replies.shift()}}
  const fetch=speechFetch(scope,proxy,stage=>stages.push(stage))
  assert.equal((await fetch(proxy+config)).status,503)
  assert.equal(await (await fetch(proxy+config)).text(),'<html>login</html>')
  assert.equal(caches.files.size,0)
  assert.equal(await (await fetch(proxy+config)).text(),'{}')
  assert.equal(await (await fetch(proxy+config)).text(),'{}')
  const privateInit={headers:{Authorization:'Bearer fixture'}}
  for(const path of ['https://queue.test/api/voice/audio',proxy+config+'?test',proxy+'transformers.min.js',
    remote.replace(whisperRevision,'main')+'config.json'])await fetch(path,privateInit)
  assert.equal(caches.files.size,1)
  assert.deepEqual(stages,[true,false,true,false,true,false])
  assert.equal(requests.length,7)
  assert(requests.slice(3).every(([,options])=>options===privateInit))
})
