// A single take owns all resources, even if permission arrives after disposal.
export function capture({wave,clock,started,ready,failed,limit}){
  let stream,recorder,context,frame,timer,source,disposed=false,stopping=false,send=false
  const chunks=[]
  let size=0
  function release(){
    clearInterval(timer)
    if(frame!=null)cancelAnimationFrame(frame)
    frame=null
    source?.disconnect()
    source=null
    context?.close().catch(()=>{})
    context=null
    stream?.getTracks().forEach(track=>track.stop())
    stream=null
  }
  function dispose(){
    disposed=true
    if(recorder){
      recorder.onstop=recorder.onerror=recorder.ondataavailable=null
      try{if(recorder.state!=='inactive')recorder.stop()}catch{}
    }
    release()
    chunks.length=0
  }
  function fail(message){
    if(disposed)return
    dispose()
    failed(Error(message))
  }
  const recordingError='Не удалось записать аудио. Выберите файл или введите текст.'
  function stop(submit=false){
    if(disposed||stopping||!recorder)return
    stopping=true
    send=submit
    try{
      if(recorder.state!=='inactive')recorder.stop()
    }catch{fail(recordingError)}
    release()
  }
  function visualize(){
    if(!context||!globalThis.requestAnimationFrame)return
    try{
      const analyser=context.createAnalyser()
      analyser.fftSize=1024
      source=context.createMediaStreamSource(stream)
      source.connect(analyser)
      const samples=new Uint8Array(analyser.fftSize)
      const bars=Array.from(wave.children)
      const levels=bars.map(()=>0)
      const interval=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches?250:65
      let last=0
      function draw(now){
        if(!context)return
        if(now-last>=interval&&context.state==='running'){
          last=now
          analyser.getByteTimeDomainData(samples)
          let energy=0
          for(const sample of samples)energy+=((sample-128)/128)**2
          levels.shift()
          levels.push(Math.min(1,Math.sqrt(energy/samples.length)*6))
          bars.forEach((bar,i)=>bar.style.height=(4+levels[i]*96)+'%')
          wave.hidden=false
        }
        frame=requestAnimationFrame(draw)
      }
      frame=requestAnimationFrame(draw)
    }catch{wave.hidden=true}
  }
  async function start(){
    const media=globalThis.navigator?.mediaDevices
    if(!media?.getUserMedia||!globalThis.MediaRecorder)return fail('Запись в браузере недоступна. Выберите файл или введите текст.')
    try{
      const permission=media.getUserMedia({audio:true})
      // Resume during the tap for WebKit. The meter is optional.
      try{
        const Audio=window.AudioContext||window.webkitAudioContext
        if(Audio){
          context=new Audio()
          context.resume().catch(()=>{})
        }
      }catch{}
      stream=await permission
    }catch{return fail('Нет доступа к микрофону. Разрешите запись или выберите файл.')}
    if(disposed){release();return}
    if(document.hidden)return fail('Запись остановлена. Нажмите «Записать снова».')
    try{
      const mimeType=['audio/webm','audio/ogg','audio/mp4'].find(type=>MediaRecorder.isTypeSupported?.(type))
      try{recorder=new MediaRecorder(stream,{...(mimeType?{mimeType}:{}),audioBitsPerSecond:64000})}
      catch{recorder=new MediaRecorder(stream)}
      recorder.ondataavailable=({data})=>{
        if(!data.size)return
        size+=data.size
        if(size>limit)return fail('Запись больше 4 МБ. Запишите короче.')
        chunks.push(data)
      }
      recorder.onerror=()=>fail(recordingError)
      recorder.onstop=()=>{
        if(disposed)return
        const blob=new Blob(chunks,{type:recorder.mimeType||chunks[0]?.type||mimeType})
        dispose()
        ready(blob,send&&!document.hidden)
      }
      recorder.start(500)
      started()
      visualize()
      const startTime=Date.now()
      const tick=()=>{
        const seconds=Math.min(60,Math.floor((Date.now()-startTime)/1000))
        clock.textContent=seconds===60?'01:00':'00:'+String(seconds).padStart(2,'0')
        if(seconds>=60)stop()
      }
      timer=setInterval(tick,200)
      tick()
    }catch{fail(recordingError)}
  }
  return {start,stop,dispose,pause(){send=false;stop()}}
}
