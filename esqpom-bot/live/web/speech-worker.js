// Loaded only after the user opts in. No app data or credentials enter this worker.
import {pipeline,env} from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js'

env.allowLocalModels=false
env.backends.onnx.wasm.numThreads=1
env.backends.onnx.wasm.wasmPaths='https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/'
self.onmessage=async({data})=>{
  try{
    const transcribe=await pipeline('automatic-speech-recognition','Xenova/whisper-tiny',{
      quantized:true,
      progress_callback:p=>{
        if(p.status==='progress'&&Number.isFinite(p.progress))self.postMessage({progress:Math.round(p.progress)})
      }
    })
    self.postMessage({ready:true})
    const result=await transcribe(data,{language:'russian',task:'transcribe',chunk_length_s:30,stride_length_s:5})
    self.postMessage({text:result.text})
  }catch{self.postMessage({error:true})}
}
