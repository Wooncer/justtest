import {speechProxy} from './deployment.js'
import {speechEngine,whisperRevision,speechFetch} from './speech-cache.js'

const speechRoot=new URL('/speech-assets/',self.location.href).href
let model,notify
self.fetch=speechFetch(self,speechRoot,loading=>notify?.({stage:loading?'download':'model'}))

async function openModel(onModel){
  let lib,base
  if(speechProxy&&self.name!=='local-demo')try{
    lib=await import(speechRoot+'transformers.min.js')
    base=speechRoot
  }catch{}
  if(!lib){
    lib=await import(speechEngine+'transformers.min.js')
    base=speechEngine
  }
  const {pipeline,env}=lib
  // Transformers' own CacheStorage setup can reject in private WebViews.
  env.useBrowserCache=false
  env.allowLocalModels=base===speechRoot
  env.localModelPath=speechRoot
  env.allowRemoteModels=true
  env.backends.onnx.wasm.numThreads=1
  env.backends.onnx.wasm.wasmPaths=base
  onModel()
  return pipeline('automatic-speech-recognition','Xenova/whisper-tiny',{
    quantized:true,revision:whisperRevision
  })
}

// The worker sends progress and text. Recorded samples stay on the device.
self.onmessage=async({data})=>{
  if(notify)return
  // An older Pages tab can still start a worker with bare audio samples.
  const {id,samples=data}=data
  notify=message=>self.postMessage({id,...message})
  let stage='engine'
  try{
    if(!model){
      notify({stage})
      model=await openModel(()=>{stage='model';notify({stage})})
    }
    stage='recognition'
    notify({stage})
    const result=await model(samples,{language:'russian',task:'transcribe',chunk_length_s:30,stride_length_s:5})
    notify({text:result.text})
  }catch(err){
    const reason=String(err?.message||err)
    const error=/out of memory|allocation failed|memory access/i.test(reason)?'memory':
      /wasm|webassembly|simd|backend available/i.test(reason)?'wasm':stage
    notify({error})
  }finally{notify=null}
}
