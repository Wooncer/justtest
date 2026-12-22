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

const hint='Коснитесь поля «Текст поручения» и нажмите микрофон на клавиатуре.'
const errors={
  engine:'Не загрузился модуль распознавания. Проверьте подключение к интернету.',
  worker:'Браузер заблокировал запуск распознавания. Откройте сайт в Safari или используйте диктовку клавиатуры.',
  memory:'Устройству не хватило памяти. Закройте лишние вкладки и запишите более короткую фразу.',
  model:'Не удалось скачать модель речи. Проверьте подключение и повторите загрузку.',
  wasm:'Браузер не смог запустить модель речи. Откройте сайт в Safari или используйте диктовку клавиатуры.',
  recognition:'Не получилось разобрать эту запись. Повторите фразу ближе к микрофону.',
  timeout:'Распознавание заняло слишком много времени. Попробуйте короткую запись.',
  empty:'Не удалось разобрать слова. Попробуйте ещё раз или используйте диктовку клавиатуры.'
}

export function openVoice({request,refresh,create,local=false,cloud=false,lead=false}){
  if(document.getElementById('voiceDialog'))return
  const Native=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition
  const dialog=document.createElement('dialog')
  dialog.id='voiceDialog'
  dialog.setAttribute('aria-labelledby','voiceHeading')
  dialog.innerHTML=`<div class="modalHead"><h2 id="voiceHeading">${local?'Голосовой ввод':'Голосовое из Telegram'}</h2>
    <button id="voiceClose" aria-label="Закрыть">×</button></div>
    <div class="inside">
      ${local?`<section class="dictation">
        <button id="dictate" class="secondary" type="button">${Native?'Диктовать сразу':'Открыть клавиатуру'}</button>
        <small id="dictateHelp">${Native?'Речь распознаёт браузер. Он может передавать её службе диктовки устройства.':'Нажмите микрофон на клавиатуре и продиктуйте поручение.'}</small>
      </section>`:''}
      <form method="dialog"><label>Текст поручения<textarea name="text" required maxlength="800" rows="3" placeholder="Например, паспорт по заказу 00123 завтра к 15:30"></textarea></label>
        <small>${local&&Native?hint:'Перед созданием вы сможете проверить номер и срок.'}</small>
        <footer><button class="primary" id="parseVoice">Разобрать текст</button></footer>
      </form>
      <p role="status" id="voiceStatus"></p>
      <p role="alert" id="voiceError"></p>
      <button id="stopModel" type="button" class="secondary" hidden>Остановить распознавание</button>
      ${local?`<section class="audioEntry">
        <h3>Запись или файл</h3>
        <div class="voiceFiles">
          <button type="button" id="record" class="secondary">Записать аудио</button>
          <button type="button" id="pickFile" class="secondary">Выбрать файл</button>
          <input id="recordFile" type="file" hidden aria-label="Аудиофайл" accept="audio/*,.ogg,.webm,.m4a,.mp4">
        </div><small>До 60 секунд и 4 МБ</small>
      </section>`:''}
      <audio controls hidden preload="metadata"></audio>
      <section id="speechOptions" hidden>
        <div id="cloudSpeech" hidden>
          <button class="secondary" id="transcribe">Распознать через Groq</button>
          <small>Запись будет передана в Groq для распознавания.</small>
        </div>
        <div id="offline">
          <button class="secondary" id="download">Распознать на устройстве</button>
          <small>При первом запуске загрузится около 54 МБ. Запись останется на устройстве.</small>
        </div>
      </section>
      ${lead&&!cloud?'<small id="cloudHint">Чтобы включить автоматическую расшифровку в Telegram, добавьте ключ Groq в разделе «Профиль» → «Сотрудники».</small>':''}
    </div>`
  document.body.append(dialog)
  const $=selector=>dialog.querySelector(selector)
  const status=$('#voiceStatus'),error=$('#voiceError'),audio=$('audio'),text=$('textarea')
  let blob,url,stream,recorder,timer,worker,watchdog,version,busy=false
  let cancelModel,dictation
  $('#cloudSpeech').hidden=!cloud
  const enabled=()=>{
    for(const button of dialog.querySelectorAll('button:not(#voiceClose),input'))button.disabled=busy
    if(cancelModel)$('#stopModel').disabled=false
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
  const stopWhenHidden=()=>{if(document.hidden){stop();try{dictation?.stop()}catch{}}}
  document.addEventListener('visibilitychange',stopWhenHidden)
  dialog.onclose=()=>{
    document.removeEventListener('visibilitychange',stopWhenHidden)
    stop()
    clearTimeout(watchdog)
    cancelModel?.()
    try{dictation?.abort()}catch{}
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
    status.textContent=cloud?'Выберите способ распознавания.':'Запись готова. Нажмите «Распознать на устройстве».'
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
      button.textContent='Записать аудио'
    }
  }
  function keyboard(){
    if(!dialog.open)return
    text.focus()
    status.textContent='Нажмите микрофон на клавиатуре и продиктуйте поручение.'
  }

  async function dictate(){
    const button=$('#dictate')
    const existing=text.value.trim()
    audio.pause()
    let done,fail,timeout,finish
    try{
      const speech=dictation=new Native()
      speech.lang='ru-RU'
      speech.continuous=false
      speech.interimResults=true
      const ended=new Promise((resolve,reject)=>{done=resolve;fail=reject})
      speech.onresult=e=>{
        if(!dialog.open||dictation!==speech)return
        const part=Array.from(e.results,r=>r[0]?.transcript||'').join(' ').trim()
        if(part)text.value=[existing,part].filter(Boolean).join(' ').slice(0,800)
      }
      speech.onerror=e=>fail(Error(e.error||'unknown'))
      speech.onend=()=>done()
      speech.start()
      button.disabled=false
      button.textContent='Остановить диктовку'
      button.className='red'
      status.textContent='Слушаю. Назовите поручение, номер и срок.'
      finish=setTimeout(()=>{try{speech.stop()}catch{fail(Error('timeout'))}},maxSeconds*1000)
      timeout=setTimeout(()=>fail(Error('timeout')),65000)
      await ended
      if(text.value.trim()===existing)throw Error('no-speech')
      status.textContent='Проверьте текст и нажмите «Разобрать текст».'
    }catch(e){
      if(!dialog.open)return
      const reason=e.message==='no-speech'?'Не расслышал фразу.':e.message==='not-allowed'?'Браузер не разрешил диктовку.':'В этом окне недоступна диктовка браузера.'
      if(e.message!=='no-speech'){
        button.onclick=keyboard
        $('#dictateHelp').textContent='Используйте микрофон на клавиатуре устройства.'
      }
      throw Error(reason+' '+hint)
    }finally{
      clearTimeout(timeout)
      clearTimeout(finish)
      if(dictation){
        dictation.onend=dictation.onresult=dictation.onerror=null
        try{dictation.abort()}catch{}
      }
      dictation=null
      button.textContent=button.onclick===keyboard?'Открыть клавиатуру':'Диктовать сразу'
      button.className='secondary'
    }
  }
  if(local){
    $('#dictate').onclick=Native?()=>dictation?dictation.stop():run(dictate):keyboard
    $('#pickFile').onclick=()=>$('#recordFile').click()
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
    text.scrollIntoView?.({block:'center',behavior:'smooth'})
    status.textContent=words.length>800?'Сохранены первые 800 символов. Проверьте текст.':'Готово. Проверьте номер и срок.'
  }
  function recognize(handler){
    if(text.value.trim()&&!confirm('Заменить введённый текст результатом распознавания?'))return
    audio.pause()
    run(handler)
  }
  if(cloud)$('#transcribe').onclick=()=>recognize(async()=>{
    status.textContent='Распознаём на сервере…'
    try{
      const type=blob.type.split(';')[0]
      const ext=blob.name?.split('.').pop().toLowerCase()
      const mime=type.startsWith('audio/')?type:'audio/'+ext
      const payload=local?{audio:await base64(blob),mime}:{version}
      if(!dialog.open)return
      transcript((await request('/api/voice/transcribe',payload)).text)
    }catch(e){
      if(e.status===503)$('#cloudSpeech').hidden=true
      throw e
    }
  })
  $('#download').onclick=()=>recognize(async()=>{
    status.textContent='Подготовка записи…'
    const samples=await mono(blob)
    if(!dialog.open)return
    if(typeof Worker==='undefined'||typeof WebAssembly==='undefined')throw Error(errors.wasm)
    status.textContent='Подключаем модуль распознавания…'
    try{
      const value=await new Promise((resolve,reject)=>{
        const failure=code=>reject(Error(errors[code]||errors.recognition))
        try{worker=new Worker(new URL('./speech-worker.js',import.meta.url),{type:'module'})}
        catch{return failure('worker')}
        cancelModel=()=>resolve(null)
        $('#stopModel').hidden=false
        $('#stopModel').disabled=false
        $('#stopModel').onclick=cancelModel
        watchdog=setTimeout(()=>failure('timeout'),180000)
        worker.onerror=()=>failure('worker')
        worker.onmessageerror=()=>failure('worker')
        worker.onmessage=({data})=>{
          if(data.error)failure(data.error)
          else if(data.stage==='model')status.textContent='Загружаем модель. При первом запуске понадобится около 54 МБ.'
          else if(data.stage==='recognition')status.textContent='Распознаём запись на этом устройстве…'
          else if(data.mb)status.textContent='Загружаем модель · '+data.mb+' МБ'
          else if('text' in data)data.text?.trim()?resolve(data.text):failure('empty')
        }
        worker.postMessage(samples,[samples.buffer])
      })
      if(value===null){status.textContent='Распознавание остановлено. Запись сохранена в этом окне.';return}
      transcript(value)
    }finally{
      clearTimeout(watchdog)
      worker?.terminate()
      worker=cancelModel=null
      $('#stopModel').hidden=true
      $('#stopModel').onclick=null
    }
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
