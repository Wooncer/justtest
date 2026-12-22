import test from 'node:test'
import assert from 'node:assert/strict'
import {handle} from '../server/router.js'
test('fixed model file allowlist excludes audio, arbitrary URLs and user credentials',async t=>{
  const original=globalThis.fetch
  t.after(()=>{globalThis.fetch=original})
  const calls=[]
  globalThis.fetch=async (url,options)=>{
    calls.push({url,options})
    return new Response('asset',{headers:{'Content-Type':'application/octet-stream'}})
  }
  const get=(name,method='GET')=>handle(new Request('https://queue.test/speech-assets/'+name,{headers:{Authorization:'Bearer fixture'},method}),{},{})
  for(const name of ['https://invalid.test','Xenova/whisper-tiny/unknown.bin','server.js','Xenova/other/config.json']){
    assert.equal((await get(name)).status,404)
  }
  assert.equal((await get('ort-wasm-simd.wasm','POST')).status,404)
  assert.equal(calls.length,0)
  const model=await get('Xenova/whisper-tiny/config.json?ignored=1')
  assert.equal(model.status,200)
  assert.equal(model.headers.get('content-type'),'application/json')
  assert.equal(await model.text(),'asset')
  assert.equal(calls[0].options.body,undefined)
  assert.equal(calls[0].options.headers,undefined)
  assert(!calls[0].url.includes('?'))
  assert.match(calls[0].url,/^https:\/\/huggingface.co\/Xenova\/whisper-tiny\/resolve\/[a-f0-9]{40}\/config.json$/)
  assert.equal((await get('ort-wasm-simd.wasm')).headers.get('content-type'),'application/wasm')
  assert.equal((await get('transformers.min.js')).status,404,'do not serve a modified library')
})
