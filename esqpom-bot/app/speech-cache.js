export const speechEngine='https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/'
export const whisperRevision='5332fcc35e32a33b86612b9a57a89be7906102b1'
const model='Xenova/whisper-tiny/'
const huggingFace='https://huggingface.co/'+model+'resolve/'+whisperRevision+'/'
const models=new Set(['config.json','generation_config.json','preprocessor_config.json',
  'tokenizer_config.json','tokenizer.json','onnx/encoder_model_quantized.onnx','onnx/decoder_model_merged_quantized.onnx'])
const wasm=new Set(['ort-wasm.wasm','ort-wasm-simd.wasm'])
const cacheName='esqpom-speech-transformers-2.17.2-'+whisperRevision
const downloadOptions={method:'GET',credentials:'omit',referrerPolicy:'no-referrer'}

function asset(url,proxy){
  if(url.startsWith(huggingFace)){
    const name=url.slice(huggingFace.length)
    if(models.has(name))return name
  }
  if(url.startsWith(proxy+model)){
    const name=url.slice((proxy+model).length)
    if(models.has(name))return name
  }
  for(const root of [speechEngine,proxy]){
    if(url.startsWith(root)&&wasm.has(url.slice(root.length)))return url.slice(root.length)
  }
}

function cacheable(response,name){
  if(response?.status!==200||!response.body)return false
  const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if(name.endsWith('.json'))return type==='application/json'||type==='text/plain'
  if(name.endsWith('.wasm'))return type==='application/wasm'||type==='application/octet-stream'
  return ['application/octet-stream','binary/octet-stream'].includes(type)
}

async function bounded(work,ms=1500){
  let timer
  try{
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise(resolve=>{timer=setTimeout(resolve,ms)})
    ])
  }catch{return undefined}
  finally{clearTimeout(timer)}
}

async function persistentStore(scope){
  const cache=await bounded(()=>scope.caches?.open(cacheName))
  if(cache)return cache
  const db=await bounded(()=>new Promise((resolve,reject)=>{
    const req=scope.indexedDB.open(cacheName,1)
    req.onupgradeneeded=()=>req.result.createObjectStore('files')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=req.onblocked=reject
  }))
  if(!db)return
  return {
    match(key){
      return new Promise((resolve,reject)=>{
        const req=db.transaction('files').objectStore('files').get(key)
        req.onerror=reject
        req.onsuccess=()=>{
          const blob=req.result
          resolve(blob&&new Response(blob,{headers:{'Content-Type':blob.type}}))
        }
      })
    },
    async put(key,response){
      const blob=await response.blob()
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('files','readwrite')
        tx.oncomplete=resolve
        tx.onerror=tx.onabort=reject
        tx.objectStore('files').put(blob,key)
      })
    }
  }
}

export function speechFetch(scope,proxy,networkChanged){
  const fetch=scope.fetch.bind(scope)
  let storage,downloading=0
  return async(input,init)=>{
    const url=typeof input==='string'?input:input?.url||input?.href
    const name=url&&(init?.method||input?.method||'GET').toUpperCase()==='GET'&&asset(url,proxy)
    if(!name)return fetch(input,init)
    storage??=persistentStore(scope)
    const cache=await storage
    // Use identical keys on Pages and in its local demo, whichever source
    // provided the fixed version of the file. CacheStorage is scoped to the origin.
    const key=new URL('/.cache/esqpom-speech/'+name,scope.location.href).href
    const hit=cache&&await bounded(()=>cache.match(key))
    if(cacheable(hit,name))return hit
    if(++downloading===1)networkChanged(true)
    try{
      const response=await fetch(url,downloadOptions)
      if(cache&&cacheable(response,name))await bounded(async()=>{
        if(name.endsWith('.json')){
          const parsed=await response.clone().json()
          if(!parsed||typeof parsed!=='object')return
        }
        await cache.put(key,response.clone())
      },5000)
      return response
    }finally{
      if(--downloading===0)networkChanged(false)
    }
  }
}
