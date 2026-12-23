// The parser uses the branch clock. Keep partial dates and times in that zone too.
export function review({fields,raw,recording,timezone,categories,show,modal,save}){
  const offset=Number(timezone.slice(3))*3600000
  const local=stamp=>new Date(stamp+offset).toISOString()
  show('Проверьте поручение',`<form class="review">
    <div class="reviewHint" role="status"></div>
    <label>Что сделать<textarea name="action" required maxlength="240" rows="2" placeholder="Например, подготовить паспорт"></textarea></label>
    <label>Компания<input name="company" maxlength="160" placeholder="Можно оставить пустым"></label>
    <fieldset><legend>Когда · <span></span></legend>
      <div class="dates"><label>Дата<input type="date" name="date" required></label><label>Время<input type="time" name="time" required></label></div>
      <div class="quick">
        <button type="button" data-hours="1">Через час</button>
        <button type="button" data-hours="2">Через 2 часа</button>
        <button type="button" data-hours="0">Завтра в 10:00</button>
      </div>
    </fieldset>
    <label>Категория<select name="category" required><option value="">Выберите категорию</option>${categories.map(c=>'<option>'+c+'</option>').join('')}</select></label>
    <div class="numberLine"><label>Номер документа<input name="number" maxlength="40" required placeholder="Например, 00123"></label>
      <button type="button" class="secondary" data-no-number>Без номера</button></div>
    <label>Примечание<textarea name="note" maxlength="800" rows="2" placeholder="Дополнительные детали"></textarea></label>
    <details><summary>${recording?'Запись и расшифровка':'Исходная расшифровка'}</summary>
      ${recording?'<audio controls preload="metadata" aria-label="Исходная запись"></audio>':''}<p class="note"></p></details>
    <footer><button type="button" data-close>Отказаться</button><button type="button" class="primary">Добавить в очередь</button></footer>
  </form>`)
  const viewport=globalThis.visualViewport
  if(viewport){
    const resize=()=>{
      modal.style.setProperty('--reviewHeight',viewport.height+'px')
      modal.style.setProperty('--reviewTop',viewport.offsetTop+'px')
    }
    viewport.addEventListener('resize',resize)
    viewport.addEventListener('scroll',resize)
    modal.addEventListener('close',()=>{
      viewport.removeEventListener('resize',resize)
      viewport.removeEventListener('scroll',resize)
      modal.style.removeProperty('--reviewHeight')
      modal.style.removeProperty('--reviewTop')
    },{once:true})
    resize()
  }
  const form=modal.querySelector('.review'),inputs=form.elements
  if(recording){
    const player=form.querySelector('audio')
    const url=URL.createObjectURL(recording)
    player.src=url
    const pause=()=>player.pause()
    const hide=()=>{if(document.hidden)pause()}
    const details=form.querySelector('details')
    details.ontoggle=()=>{if(!details.open)pause()}
    document.addEventListener('visibilitychange',hide)
    modal.addEventListener('close',()=>{
      details.ontoggle=null
      document.removeEventListener('visibilitychange',hide)
      pause()
      player.removeAttribute('src')
      player.load()
      URL.revokeObjectURL(url)
    },{once:true})
  }
  form.querySelector('legend span').textContent=timezone
  form.querySelector('.note').textContent=raw
  for(const name of ['action','company','category','number','note'])inputs[name].value=fields[name]??''
  function fill(iso){
    inputs.date.value=iso.slice(0,10)
    inputs.time.value=iso.slice(11,16)
  }
  if(fields.due)fill(local(fields.due))
  else{
    if(Number.isFinite(fields.date))inputs.date.value=local(fields.date).slice(0,10)
    if(Number.isFinite(fields.clock))inputs.time.value=new Date(fields.clock).toISOString().slice(11,16)
  }
  const due=()=>Date.parse(inputs.date.value+'T'+inputs.time.value+'Z')-offset
  function check(){
    for(const name of ['action','number']){
      const input=inputs[name]
      input.setCustomValidity(input.value.trim()?'':'Заполните поле.')
    }
    inputs.time.setCustomValidity(due()<=Date.now()?'Укажите будущий срок.':'')
    const missing=Array.from(form.querySelectorAll(':required')).filter(input=>!input.validity.valid)
    form.querySelector('.reviewHint').textContent=missing.length?'Заполните выделенные поля, чтобы продолжить.':'Проверьте детали перед добавлением в очередь.'
  }
  form.oninput=check
  form.querySelectorAll('[data-hours]').forEach(button=>button.onclick=()=>{
    const hours=Number(button.dataset.hours)
    fill(hours?local(Date.now()+hours*3600000):local(Date.now()+86400000).slice(0,11)+'10:00')
    check()
  })
  form.querySelector('[data-no-number]').onclick=()=>{
    inputs.number.value='Без номера'
    check()
  }
  check()
  form.onsubmit=e=>e.preventDefault()
  const confirm=form.querySelector('.primary')
  confirm.onclick=async()=>{
    if(confirm.disabled)return
    check()
    if(!form.reportValidity())return
    confirm.disabled=true
    try{
      await save({type:'create',...Object.fromEntries(['action','company','category','number','note'].map(key=>[key,inputs[key].value])),due:due()})
    }finally{if(!confirm.dataset.uncertain)confirm.disabled=false}
  }
}
