let worker,mode,idle,nextId=0
const idleMs=45000
const timeoutMs=180000

function release(){
  clearTimeout(idle)
  if(worker){
    worker.onmessage=worker.onerror=worker.onmessageerror=null
    worker.terminate()
    worker=null
  }
}

export function recognizeSpeech(samples,{localOnly,signal,progress,errors}){
  if(signal.aborted)return Promise.resolve(null)
  const name=localOnly?'local-demo':'whisper'
  if(mode!==name)release()
  clearTimeout(idle)
  return new Promise((resolve,reject)=>{
    try{
      worker??=new Worker(new URL('./speech-worker.js?v=2',import.meta.url),{type:'module',name})
      mode=name
    }catch{reject(Error(errors.worker));return}
    const current=worker,id=++nextId
    function finish(value,error,keep=false){
      if(current.onmessage!==receive)return
      clearTimeout(watchdog)
      signal.removeEventListener('abort',cancel)
      current.onmessage=current.onerror=current.onmessageerror=null
      if(keep){
        idle=setTimeout(release,idleMs)
        idle?.unref?.()
      }else release()
      if(error)reject(Error(errors[error]||errors.recognition))
      else resolve(value)
    }
    function cancel(){finish(null)}
    function receive({data}){
      if(data.id!==id)return
      if(data.error)finish(null,data.error)
      else if(data.stage)progress(data.stage)
      else if('text' in data){
        if(data.text?.trim())finish(data.text,null,true)
        else finish(null,'empty',true)
      }
    }
    const watchdog=setTimeout(()=>finish(null,'timeout'),timeoutMs)
    signal.addEventListener('abort',cancel,{once:true})
    current.onerror=current.onmessageerror=()=>finish(null,'worker')
    current.onmessage=receive
    try{current.postMessage({id,samples},[samples.buffer])}
    catch{finish(null,'worker')}
  })
}
