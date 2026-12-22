import {hex} from './util.js'

// A fixed set of public inference files. No audio, user data or client headers
// are included in these downloads. The browser does the actual transcription.
const engine='https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/'
const revision='5332fcc35e32a33b86612b9a57a89be7906102b1'
const root='https://huggingface.co/Xenova/whisper-tiny/resolve/'+revision+'/'
const modelFiles=new Set(['config.json','generation_config.json','preprocessor_config.json','tokenizer_config.json','tokenizer.json',
  'onnx/encoder_model_quantized.onnx','onnx/decoder_model_merged_quantized.onnx'])
const wasm=new Set(['ort-wasm.wasm','ort-wasm-simd.wasm'])
const missing=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
export async function speechResource(path){
  const name=path.slice('/speech-assets/'.length)
  const file=name.startsWith('Xenova/whisper-tiny/')?name.slice('Xenova/whisper-tiny/'.length):''
  const module=name==='transformers.min.js'
  if(!module&&!wasm.has(name)&&!modelFiles.has(file))return missing()
  const src=file?root+file:engine+name
  const type=module?'text/javascript':wasm.has(name)?'application/wasm':file.endsWith('.json')?'application/json':'application/octet-stream'
  try{
    const resource=await fetch(src,{method:'GET',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(90000),cf:{cacheEverything:true,cacheTtl:86400}})
    if(resource.status!==200||!resource.body||resource.headers.get('content-type')?.includes('text/html'))return missing()
    let content=resource.body
    if(module){
      content=await resource.arrayBuffer()
      if(hex(await crypto.subtle.digest('SHA-256',content))!=='bcf7cf304e51f470ed59409622b9d6ffbad80dfcf5baf6a40c919e4b9c4ff812')return missing()
    }
    const headers={'Content-Type':type,'Cache-Control':'private, max-age=604800, immutable','X-Content-Type-Options':'nosniff'}
    return new Response(content,{headers})
  }catch{return missing()}
}
