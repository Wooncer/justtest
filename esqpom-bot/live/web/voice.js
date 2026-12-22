const maxBytes=4*1024*1024
const maxSeconds=60
const formats=['audio/webm','audio/ogg','audio/mp4']
function base64(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(Error('Не удалось прочитать файл.'))
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.readAsDataURL(blob)
  })
}

async function mono(blob){
  const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext
  if(!Offline)throw Error('Браузер не поддерживает локальную обработку аудио.')
  let buffer
  try{
    buffer=await new Offline(1,1,16000).decodeAudioData(await blob.arrayBuffer())
  }catch{throw Error('Браузер не смог открыть запись. Выберите другой формат или введите текст.')}
  if(buffer.duration>maxSeconds+0.5)throw Error('Запись длиннее минуты. Выберите более короткую.')
  const context=new Offline(1,Math.ceil(buffer.duration*16000),16000)
  const source=context.createBufferSource()
  source.buffer=buffer
  source.connect(context.destination)
  source.start()
  return (await context.startRendering()).getChannelData(0)
}

export function openVoice({request,refresh,create,local=false}){
  if(document.getElementById('voiceDialog'))return
  const dialog=document.createElement('dialog')
  dialog.id='voiceDialog'
  dialog.setAttribute('aria-labelledby','voiceHeading')
  dialog.innerHTML=`<div class="modalHead"><h2 id="voiceHeading">${local?'Голосовой ввод':'Голосовое из Telegram'}</h2>
    <button id="voiceClose" aria-label="Закрыть">×</button></div>
    <div class="inside">
      ${local?`<div class="actions">
        <button id="record" class="secondary">Начать запись</button>
        <label id="fileLabel">Или выберите аудиофайл<input id="recordFile" type="file" accept="audio/*,.ogg,.webm,.m4a,.mp4"></label>
        <small>До 60 секунд и 4 МБ.</small></div>`:''}
      <audio controls hidden preload="metadata"></audio>
      <section id="speechOptions" hidden>
        <small>При серверном распознавании запись передаётся в Groq, если сервис подключён.</small>
        <button class="secondary" id="transcribe">Распознать на сервере</button>
        <details id="offline"><summary>Распознать на устройстве</summary>
          <small>Бесплатная модель Whisper Tiny и библиотеки загрузятся с Hugging Face и jsDelivr. Потребуется несколько десятков МБ. Запись обрабатывается в браузере.</small>
          <button class="secondary" id="download">Загрузить модель и распознать</button>
        </details>
      </section>
      <p role="status" id="voiceStatus"></p>
      <p role="alert" id="voiceError"></p>
      <form method="dialog"><label>Текст поручения<textarea name="text" required maxlength="800" placeholder="Подготовь паспорт по заказу 00123 завтра к 15:30"></textarea></label>
        <small>Проверьте текст или введите его вручную. Создание нужно будет подтвердить.</small>
        <footer><button class="primary" id="parseVoice">Разобрать текст</button></footer>
      </form>
    </div>`
  document.body.append(dialog)
  const $=selector=>dialog.querySelector(selector)
  const status=$('#voiceStatus'),error=$('#voiceError'),audio=$('audio'),text=$('textarea')
  let blob,url,stream,recorder,timer,worker,watchdog,version,busy=false
  const enabled=()=>{
    for(const button of dialog.querySelectorAll('button:not(#voiceClose),input'))button.disabled=busy
    text.readOnly=busy
    if(!local&&version===undefined)$('#parseVoice').disabled=true
  }
  async function run(work){
    if(busy)return
    busy=true
    enabled()
    status.textContent=error.textContent=''
    try{await work()}
    catch(e){
      error.textContent=e.message
      status.textContent=''
      if(e.status===409&&dialog.open)refresh().catch(()=>{})
    }finally{
      busy=false
      enabled()
    }
  }
  function stop(){
    clearInterval(timer)
    if(recorder?.state==='recording')recorder.stop()
    stream?.getTracks().forEach(track=>track.stop())
  }
  const stopWhenHidden=()=>{if(document.hidden)stop()}
  document.addEventListener('visibilitychange',stopWhenHidden)
  dialog.onclose=()=>{
    document.removeEventListener('visibilitychange',stopWhenHidden)
    stop()
    clearTimeout(watchdog)
    worker?.terminate()
    audio.pause()
    if(url)URL.revokeObjectURL(url)
    dialog.remove()
  }
  $('#voiceClose').onclick=()=>dialog.close()
  dialog.showModal()

  function attach(file){
    if(!dialog.open)return
    audio.pause()
    if(url)URL.revokeObjectURL(url)
    audio.hidden=$('#speechOptions').hidden=true
    blob=null
    if(!file?.size)throw Error('Пустая запись. Запишите ещё раз или введите текст.')
    if(file.size>maxBytes)throw Error('Запись больше 4 МБ. Выберите файл поменьше.')
    blob=file
    url=URL.createObjectURL(blob)
    audio.src=url
    audio.hidden=$('#speechOptions').hidden=false
    status.textContent='Прослушайте запись и выберите способ распознавания.'
  }

  async function record(){
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('Запись в браузере недоступна. Выберите файл или введите текст.')
    audio.pause()
    try{stream=await navigator.mediaDevices.getUserMedia({audio:true})}
    catch{throw Error('Нет доступа к микрофону. Разрешите запись или выберите файл.')}
    if(!dialog.open||document.hidden){stop();return}
    const button=$('#record')
    try{
      const mimeType=formats.find(type=>MediaRecorder.isTypeSupported(type))
      recorder=new MediaRecorder(stream,{...(mimeType?{mimeType}:{}),audioBitsPerSecond:64000})
      const chunks=[]
      let size=0
      const result=new Promise((resolve,reject)=>{
        recorder.ondataavailable=({data})=>{
          chunks.push(data)
          size+=data.size
          if(size>maxBytes)stop()
        }
        recorder.onerror=()=>reject(Error('Не удалось записать аудио. Выберите файл или введите текст.'))
        recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||chunks[0]?.type||mimeType}))
      })
      recorder.start(500)
      button.disabled=false
      button.textContent='Остановить запись'
      button.className='red'
      const start=Date.now()
      const tick=()=>{
        const seconds=Math.floor((Date.now()-start)/1000)
        status.textContent='Идёт запись · '+seconds+' из 60 с'
        if(seconds>=maxSeconds)stop()
      }
      tick()
      timer=setInterval(tick,200)
      attach(await result)
    }catch(e){
      throw e instanceof DOMException||e instanceof TypeError?Error('Запись не поддерживается. Выберите аудиофайл.'):e
    }finally{
      stop()
      button.className='secondary'
      button.textContent='Начать запись'
    }
  }
  if(local){
    $('#record').onclick=()=>recorder?.state==='recording'?stop():run(record)
    $('#recordFile').onchange=e=>{
      const file=e.target.files[0]
      e.target.value=''
      if(file)run(()=>attach(file))
    }
  }else run(async()=>{
    status.textContent='Получаем голосовое сообщение…'
    const pending=await request('/api/voice/pending')
    if(!dialog.open)return
    version=pending.version
    const file=await request('/api/voice/audio',undefined,version)
    attach(file)
  })

  function transcript(value){
    const words=value?.trim()
    if(!words)throw Error('Не удалось разобрать речь. Введите текст вручную.')
    text.value=words.slice(0,800)
    status.textContent=words.length>800?'Сохранены первые 800 символов. Проверьте текст.':'Готово. Проверьте номер и срок.'
  }
  function recognize(handler){
    if(text.value.trim()&&!confirm('Заменить введённый текст результатом распознавания?'))return
    audio.pause()
    run(handler)
  }
  $('#transcribe').onclick=()=>recognize(async()=>{
    status.textContent='Распознаём на сервере…'
    try{
      const type=blob.type.split(';')[0]
      const ext=blob.name?.split('.').pop().toLowerCase()
      const mime=type.startsWith('audio/')?type:'audio/'+ext
      const payload=local?{audio:await base64(blob),mime}:{version}
      if(!dialog.open)return
      transcript((await request('/api/voice/transcribe',payload)).text)
    }catch(e){
      $('#offline').open=true
      throw e
    }
  })
  $('#download').onclick=()=>recognize(async()=>{
    status.textContent='Подготовка записи…'
    const samples=await mono(blob)
    if(!dialog.open)return
    status.textContent='Загружаем модель…'
    const failed=Error('Локальное распознавание не удалось. Попробуйте другой браузер или введите текст.')
    try{
      const value=await new Promise((resolve,reject)=>{
        worker=new Worker(new URL('./speech-worker.js',import.meta.url),{type:'module'})
        watchdog=setTimeout(()=>reject(failed),300000)
        worker.onerror=()=>reject(failed)
        worker.onmessage=({data})=>{
          if(data.error)reject(failed)
          else if(data.ready)status.textContent='Распознаём на устройстве…'
          else if(data.progress!==undefined)status.textContent='Загрузка файла модели · '+data.progress+'%'
          else resolve(data.text)
        }
        worker.postMessage(samples,[samples.buffer])
      })
      transcript(value)
    }catch{throw failed}
    finally{clearTimeout(watchdog);worker?.terminate()}
  })
  $('form').onsubmit=e=>{
    e.preventDefault()
    if(!local&&version===undefined)return
    run(async()=>{
      if(!text.value.trim())throw Error('Введите текст поручения.')
      status.textContent='Проверяем данные…'
      const fields=await request('/api/voice/parse',{text:text.value.trim(),version})
      if(!dialog.open)return
      dialog.close()
      create(fields,version)
    })
  }
}
