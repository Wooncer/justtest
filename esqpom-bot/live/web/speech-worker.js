import {apiOrigin} from './deployment.js'
const speechRoot=new URL('/speech-assets/',apiOrigin||self.location.href).href
// Expose only coarse progress and text. Audio never enters a network request.
const cdn='https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/'
const version='5332fcc35e32a33b86612b9a57a89be7906102b1'
self.onmessage=async({data})=>{
  let stage='engine'
  try{
    self.postMessage({stage})
    let lib,base
    if(self.name!=='local-demo')try{
      lib=await import(speechRoot+'transformers.min.js')
      base=speechRoot
    }catch{}
    if(!lib){
      lib=await import(cdn+'transformers.min.js')
      base=cdn
    }
    const {pipeline,env}=lib
    // Private WebViews may expose CacheStorage but refuse caches.open().
    // Let the browser use its HTTP cache instead.
    env.useBrowserCache=false
    env.allowLocalModels=base===speechRoot
    env.localModelPath=speechRoot
    env.allowRemoteModels=true
    env.backends.onnx.wasm.numThreads=1
    env.backends.onnx.wasm.wasmPaths=base
    stage='model'
    self.postMessage({stage})
    let last=0
    const model=await pipeline('automatic-speech-recognition','Xenova/whisper-tiny',{
      quantized:true,revision:version,
      progress_callback:p=>{
        if(p.status!=='progress'||!Number.isFinite(p.loaded))return
        const mb=Math.floor(p.loaded/1048576)
        if(mb>last){last=mb;self.postMessage({mb})}
      }
    })
    stage='recognition'
    self.postMessage({stage})
    const result=await model(data,{language:'russian',task:'transcribe',chunk_length_s:30,stride_length_s:5})
    self.postMessage({text:result.text})
  }catch(err){
    const reason=String(err?.message||err)
    const error=/out of memory|allocation failed|memory access/i.test(reason)?'memory':
      /wasm|webassembly|simd|backend available/i.test(reason)?'wasm':stage
    self.postMessage({error})
  }
}
