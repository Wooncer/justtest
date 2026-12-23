import {capture} from './recorder.js'
const maxBytes=4*1024*1024
const maxSeconds=60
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

export function openVoice({request,refresh,create,local=false,cloud=false,localOnly=false}){
  if(document.getElementById('voiceDialog'))return
  const Native=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition
  const dialog=document.createElement('dialog')
  dialog.id='voiceDialog'
  dialog.setAttribute('aria-labelledby','voiceHeading')
  dialog.innerHTML=`<div class="modalHead"><h2 id="voiceHeading">${local?'Голосовое поручение':'Голосовое из Telegram'}</h2>
    <button id="voiceClose" aria-label="Закрыть">×</button></div>
    <div class="inside">
      <div id="meter" hidden>
        <div class="voiceTime"><i></i><strong id="elapsed">00:00</strong> / 01:00</div>
        <div id="wave" hidden aria-hidden="true">${'<i></i>'.repeat(48)}</div>
      </div>
      <div id="processing" hidden aria-hidden="true">${'<i></i>'.repeat(7)}</div>
      <p role="status" aria-live="polite" id="voiceStatus"></p>
      <p role="alert" id="voiceError"></p>
      <button id="stopModel" type="button" class="secondary" hidden>Отменить обработку</button>
      <audio controls hidden preload="metadata"></audio>
      <section id="speechOptions" hidden>
        <small>${cloud?'При отправке аудио получит Groq.':'Аудио останется на устройстве. Первая загрузка Whisper — около 54 МБ.'} ${localOnly?'Текст разберёт устройство.':'Текст разберёт сервер.'} Вы проверите поручение перед созданием.</small>
        <div class="voiceButtons">
          <button id="discard">Отмена</button>
          <button id="stopTake" class="secondary" aria-label="Остановить и прослушать" title="Остановить и прослушать"><span></span></button>
          <button id="again" class="secondary">Заново</button>
          <button id="sendVoice" class="primary">Отправить<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M3 4l18 8-18 8 3-8zM6 12h15"/></svg></button>
        </div>
        <div id="cloudSpeech" hidden><button id="download">Распознать на устройстве · 54 МБ</button></div>
      </section>
      <details id="manual"><summary>${local?'Файл, диктовка или текст':'Ввести текст вручную'}</summary>
        ${local?`<div class="voiceFiles">
          <button type="button" id="record" class="secondary">Записать снова</button>
          <button type="button" id="pickFile" class="secondary">Выбрать файл</button>
          <input id="recordFile" type="file" hidden aria-label="Аудиофайл" accept="audio/*,.ogg,.webm,.m4a,.mp4">
        </div><small>До 60 секунд и 4 МБ</small>
        <button id="dictate" class="secondary" type="button">${Native?'Диктовать сразу':'Открыть клавиатуру'}</button>
        <small id="dictateHelp">${Native?'Браузер может передавать речь службе диктовки устройства.':hint}</small>`:''}
        <form><label>Текст поручения<textarea name="text" required maxlength="800" rows="3" placeholder="Подготовь паспорт для ООО «Вектор» по заказу 00123 завтра к 15:30"></textarea></label>
          <footer><button class="primary" id="parseVoice">Разобрать текст</button></footer>
        </form>
      </details>
    </div>`
  document.body.append(dialog)
  const $=selector=>dialog.querySelector(selector)
  const status=$('#voiceStatus'),error=$('#voiceError'),audio=$('audio'),text=$('textarea')
  const manual=$('#manual')
  let blob,url,take,job,version,dictation,closed=false
  let phase
  function display(state,message){
    phase=state
    const live=state==='live',ready=state==='ready',processing=state==='processing'
    $('#meter').hidden=!live
    $('#processing').hidden=$('#stopModel').hidden=!processing
    $('#speechOptions').hidden=!live&&!ready
    $('#stopTake').hidden=!live
    $('#again').hidden=!ready||!local
    $('#cloudSpeech').hidden=!cloud||!ready
    $('#sendVoice').disabled=state==='stopping'
    audio.hidden=!ready
    manual.hidden=processing||state==='stopping'||(!local&&!version)
    if(processing||live)manual.open=false
    status.textContent=message
    error.textContent=''
  }
  function idle(message=''){
    display(blob?'ready':'manual',message)
    manual.open=manual.open||!blob||!!text.value
  }
  function problem(e){
    idle()
    error.textContent=e.message
    if(e.status===409)refresh?.().catch(()=>{})
  }
  function forget(){
    audio.pause()
    audio.removeAttribute?.('src')
    if(url)URL.revokeObjectURL(url)
    blob=url=null
  }
  function cancel(){
    job?.abort()
    job=null
    idle('Обработка отменена.')
  }
  function cleanup(){
    if(closed)return
    closed=true
    document.removeEventListener('visibilitychange',hide)
    globalThis.removeEventListener?.('pagehide',leave)
    take?.dispose()
    job?.abort()
    forget()
    dialog.remove()
  }
  function leave(){dialog.close();cleanup()}
  function hide(){
    if(!document.hidden)return
    audio.pause()
    if(take){
      if(phase==='waiting'){
        take.dispose()
        take=null
        idle('Запись прервана. Нажмите «Записать снова».')
      }else take.pause()
    }
    if(job)cancel()
  }
  document.addEventListener('visibilitychange',hide)
  globalThis.addEventListener?.('pagehide',leave)
  dialog.onclose=cleanup
  $('#voiceClose').onclick=$('#discard').onclick=leave
  $('#stopModel').onclick=cancel
  dialog.showModal()

  function attach(file){
    if(!file?.size)throw Error('Пустая запись. Запишите ещё раз или введите текст.')
    if(file.size>maxBytes)throw Error('Запись больше 4 МБ. Выберите файл поменьше.')
    forget()
    blob=file
    url=URL.createObjectURL(blob)
    audio.src=url
    idle('Запись готова. Можно прослушать её перед отправкой.')
  }
  function record(){
    if(take||job)return
    forget()
    manual.open=false
    display('waiting','Разрешите доступ к микрофону…')
    $('#wave').hidden=true
    for(const bar of $('#wave').children||[])bar.style.height='4%'
    take=capture({
      wave:$('#wave'),clock:$('#elapsed'),limit:maxBytes,
      started(){display('live','Идёт запись · Назовите действие, компанию, номер и срок.')},
      failed(e){take=null;problem(e)},
      ready(file,send){
        take=null
        if(!dialog.open)return
        try{attach(file);if(send)recognize(cloud)}catch(e){problem(e)}
      }
    })
    take.start()
  }
  function finish(send){
    if(!take)return
    display('stopping','Завершаем запись…')
    take.stop(send)
  }
  manual.ontoggle=()=>{
    if(!manual.open||!take)return
    if(phase==='live')finish(false)
    else if(phase==='waiting'){
      take.dispose()
      take=null
      idle()
    }
  }
  async function run(work,processing=true){
    if(job||take||!dialog.open)return
    audio.pause()
    const controller=job=new AbortController()
    if(processing)display('processing','Готовим запись…')
    else{
      error.textContent=''
      for(const button of dialog.querySelectorAll('button:not(#voiceClose):not(#dictate),input'))button.disabled=true
      text.readOnly=true
    }
    try{await work(controller.signal)}
    catch(e){if(!controller.signal.aborted&&dialog.open)problem(e)}
    finally{
      if(job===controller)job=null
      if(!processing){
        for(const button of dialog.querySelectorAll('button,input'))button.disabled=false
        text.readOnly=false
      }
    }
  }
  function keyboard(){
    if(!dialog.open)return
    text.focus()
    status.textContent='Нажмите микрофон на клавиатуре и продиктуйте поручение.'
  }

  async function dictate(signal){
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
      signal.addEventListener('abort',()=>{
        clearTimeout(finish)
        clearTimeout(timeout)
        try{speech.abort()}catch{}
        fail(Error('cancelled'))
      },{once:true})
      speech.start()
      button.disabled=false
      button.textContent='Остановить диктовку'
      button.className='red'
      status.textContent='Слушаю. Назовите поручение, номер и срок.'
      finish=setTimeout(()=>{try{speech.stop()}catch{fail(Error('timeout'))}},maxSeconds*1000)
      timeout=setTimeout(()=>fail(Error('timeout')),65000)
      await ended
      if(signal.aborted)return
      if(text.value.trim()===existing)throw Error('no-speech')
      status.textContent='Проверьте текст и нажмите «Разобрать текст».'
    }catch(e){
      if(!dialog.open||signal.aborted)return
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
  async function parse(signal){
    const raw=text.value.trim()
    if(!raw)throw Error('Введите текст поручения.')
    status.textContent='Выделяем действие, компанию и срок…'
    const fields=await request('/api/voice/parse',{text:raw,version},undefined,signal)
    if(signal.aborted||!dialog.open)return
    const recording=blob
    leave()
    create(fields,version,raw,recording)
  }
  async function offline(signal){
    const samples=await mono(blob)
    if(signal.aborted)return
    if(typeof Worker==='undefined'||typeof WebAssembly==='undefined')throw Error(errors.wasm)
    status.textContent='Подключаем модуль распознавания…'
    let worker,watchdog
    try{
      return await new Promise((resolve,reject)=>{
        const failure=code=>reject(Error(errors[code]||errors.recognition))
        try{worker=new Worker(new URL('./speech-worker.js',import.meta.url),{type:'module',name:localOnly?'local-demo':'whisper'})}
        catch{return failure('worker')}
        signal.addEventListener('abort',()=>resolve(null),{once:true})
        watchdog=setTimeout(()=>failure('timeout'),180000)
        worker.onerror=worker.onmessageerror=()=>failure('worker')
        worker.onmessage=({data})=>{
          if(signal.aborted)return
          if(data.error)failure(data.error)
          else if(data.stage==='model')status.textContent='Загружаем модель · около 54 МБ при первом запуске'
          else if(data.stage==='recognition')status.textContent='Распознаём запись на этом устройстве…'
          else if(data.mb)status.textContent='Загружаем модель · '+data.mb+' МБ'
          else if('text' in data)data.text?.trim()?resolve(data.text):failure('empty')
        }
        worker.postMessage(samples,[samples.buffer])
      })
    }finally{
      clearTimeout(watchdog)
      worker?.terminate()
    }
  }
  async function provider(signal){
    const type=blob.type.split(';')[0]
    const ext=blob.name?.split('.').pop().toLowerCase()
    const mime=type.startsWith('audio/')?type:'audio/'+ext
    const payload=local?{audio:await base64(blob),mime}:{version}
    if(signal.aborted)return
    status.textContent='Отправляем запись в Groq для распознавания…'
    return (await request('/api/voice/transcribe',payload,undefined,signal)).text
  }
  function recognize(remote){
    if(!blob||job)return
    if(text.value.trim()&&!confirm('Заменить введённый текст результатом распознавания?'))return
    run(async signal=>{
      if(audio.duration>maxSeconds+0.5&&Number.isFinite(audio.duration))throw Error('Выберите запись до одной минуты.')
      const words=await (remote?provider:offline)(signal)
      if(signal.aborted||!dialog.open)return
      if(!words?.trim())throw Error(errors.empty)
      text.value=words.trim().slice(0,800)
      if(words.trim().length>800)throw Error('Сохранены первые 800 символов. Проверьте текст.')
      await parse(signal)
    })
  }
  $('#sendVoice').onclick=()=>take?finish(true):recognize(cloud)
  $('#stopTake').onclick=()=>finish(false)
  $('#download').onclick=()=>recognize(false)
  $('form').onsubmit=e=>{
    e.preventDefault()
    if(local||version)run(parse)
  }
  if(local){
    $('#dictate').onclick=Native?()=>dictation?dictation.stop():run(dictate,false):keyboard
    $('#pickFile').onclick=()=>$('#recordFile').click()
    $('#again').onclick=$('#record').onclick=record
    $('#recordFile').onchange=e=>{
      const file=e.target.files[0]
      e.target.value=''
      if(file)try{attach(file)}catch(e){problem(e)}
    }
    record()
  }else run(async signal=>{
    status.textContent='Получаем голосовое сообщение…'
    const pending=await request('/api/voice/pending',undefined,undefined,signal)
    if(signal.aborted||!dialog.open)return
    version=pending.version
    const file=await request('/api/voice/audio',undefined,version,signal)
    if(!signal.aborted&&dialog.open)attach(file)
  })
}
