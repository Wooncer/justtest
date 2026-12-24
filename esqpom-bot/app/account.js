import {staticPages,localPC} from './deployment.js'
import {backendAddress,inviteAddress} from './backend-address.js'
const $=q=>document.querySelector(q)
const addressKey='dispatcher.justtest.esqpom.backend.v1'
const oldTokenKey='dispatcher.justtest.esqpom.session'
let apiOrigin='',token=''
const invited=staticPages?inviteAddress(location.hash):''
let setupKey=staticPages?null:new URLSearchParams(location.hash.slice(1)).get('setup')
if(staticPages){
  const values=new URLSearchParams(location.hash.slice(1))
  if(values.has('api')||values.has('setup')){
    values.delete('api')
    values.delete('setup')
    history.replaceState(null,'',location.pathname+location.search+(values.size?'#'+values:''))
  }
}else if(setupKey!==null)history.replaceState(null,'',location.pathname+location.search)
export const setup=setupKey!==null
try{
  if(staticPages){
    apiOrigin=backendAddress(localStorage.getItem(addressKey))
    sessionStorage.removeItem(oldTokenKey)
  }
  if(!setup&&(!staticPages||apiOrigin)&&(!invited||invited===apiOrigin))token=sessionStorage.getItem(tokenKey())||''
}catch{}

function tokenKey(origin=apiOrigin){
  return staticPages?'dispatcher.justtest.esqpom.session.v2:'+origin:'dispatcher.session'
}

function session(value){
  token=value
  try{
    if(value)sessionStorage.setItem(tokenKey(),value)
    else sessionStorage.removeItem(tokenKey())
  }catch{}
}

export function account({refresh,clear,show,modal,notify,person,roles,esc,current}){
  let config,serverBot=false,search='',pendingInvite=invited&&invited!==apiOrigin?invited:''
  const entry=$('#entry')
  $('#access').prepend($('.brand').cloneNode(true))

  function reset(){
    session('')
    search=''
    clear()
    config={ready:true,registration:config?.registration??false}
    welcome()
    const form=entry.querySelector('form')
    request('/api/config').then(data=>{
      if(!form?.isConnected||entry.inert)return
      const changed=data.registration!==config.registration||!data.ready
      config=data
      if(changed&&!form.elements.name.value&&!form.elements.password.value)welcome()
    }).catch(()=>{})
  }

  async function request(path,body,voiceVersion,signal){
    if(!/^\/api\/[a-z]+(?:\/[a-z]+)?$/.test(path)||staticPages&&(!apiOrigin||pendingInvite||['/api/setup','/api/telegram'].includes(path)))throw Error('Команда недоступна.')
    const origin=apiOrigin,auth=token
    const headers={}
    if(path==='/api/voice/audio'&&voiceVersion)headers['X-Voice-Version']=voiceVersion
    if(auth)headers.Authorization='Bearer '+auth
    if(body!==undefined)headers['Content-Type']='application/json'
    const controller=new AbortController()
    const abort=()=>controller.abort()
    if(signal?.aborted)abort()
    else signal?.addEventListener("abort",abort,{once:true})
    const timer=setTimeout(()=>controller.abort(),path==='/api/voice/transcribe'?50000:30000)
    let response,result
    try{
      response=await fetch(origin+path,{credentials:staticPages?'omit':'same-origin',method:body===undefined?'GET':'POST',headers,
        body:JSON.stringify(body),keepalive:path==='/api/logout',cache:'no-store',redirect:'error',signal:controller.signal})
      result=response.ok&&path==='/api/voice/audio'?await response.blob():await response.json()
    }catch{
      throw Error('Не удалось связаться с сервером поручений. Проверьте подключение и повторите попытку.')
    }finally{
      clearTimeout(timer)
      signal?.removeEventListener("abort",abort)
      if(origin===apiOrigin&&auth&&auth===token&&response?.status===401)reset()
    }
    if((origin!==apiOrigin||auth!==token)&&path!=='/api/logout')throw Error('Сеанс завершён. Войдите снова.')
    if(!response.ok)throw Object.assign(Error(typeof result?.error==='string'?result.error:'Не удалось выполнить запрос.'),{status:response.status})
    return result
  }

  const nameInput=login=>`<label>${login?'Фамилия':'ФИО'}
    <input name="name" placeholder="${login?'Иванов':'Иванов Иван Петрович'}" autocomplete="username" spellcheck="false" minlength="2" maxlength="90" required></label>
    ${login?'':'<small data-surname aria-live="polite">Укажите фамилию первой. Она станет логином.</small>'}`
  const passwordInput=login=>`<label for="userPassword">${login?'Пароль':'Новый пароль'}</label>
    <div class="password"><input id="userPassword" type="password" name="password" autocomplete="${login?'current':'new'}-password" minlength="8" maxlength="128" required>
    <button type="button" data-reveal aria-label="Показать пароль" aria-controls="userPassword">Показать</button></div>
    ${login?'':'<small>От 8 до 128 символов. Пробелы учитываются.</small>'}`
  function bindFields(root){
    const hint=root.querySelector('[data-surname]')
    const field=root.querySelector('[name=name]')
    if(hint&&field)field.oninput=()=>{
      const surname=field.value.normalize('NFKC').trim().split(/\s+/u)[0]
      hint.textContent=surname?'Для входа используйте «'+surname+'».':'Укажите фамилию первой. Она станет логином.'
    }
    const toggle=root.querySelector('[data-reveal]')
    const password=root.querySelector('[name=password]')
    toggle.onclick=()=>{
      const reveal=password.type==='password'
      password.type=reveal?'text':'password'
      toggle.textContent=reveal?'Скрыть':'Показать'
      toggle.setAttribute('aria-label',toggle.textContent+' пароль')
    }
  }
  function connect(candidate='',message=''){
    clear()
    entry.innerHTML=`<h2>Подключиться к общей очереди</h2>
      <p>Укажите HTTPS-адрес, полученный у руководителя.</p>
      <form method="post" autocomplete="off">
        <label>Адрес сервера<input name="server" inputmode="url" spellcheck="false" placeholder="https://queue.example.com" maxlength="262" required></label>
        <p role="alert"></p><button class="primary">Проверить адрес</button>
      </form>
      ${apiOrigin?'<button class="secondary" id="currentServer">Оставить текущий адрес</button><button id="forgetServer">Удалить сохранённый адрес</button>':''}
      <section class="localPrompt"><a class="secondary" href="./local.html">Попробовать на этом устройстве</a></section>`
    const form=entry.querySelector('form')
    const field=form.elements.server
    const alert=entry.querySelector('[role=alert]')
    field.value=candidate
    alert.textContent=message
    const confirmation=document.createElement('section')
    confirmation.hidden=true
    form.after(confirmation)
    function review(origin){
      confirmation.innerHTML='<p>Адрес, на который будут отправляться данные для входа</p><p><strong dir="ltr"></strong></p><button class="primary" type="button">Подтвердить адрес</button>'
      confirmation.querySelector('strong').textContent=origin
      confirmation.hidden=false
      confirmation.querySelector('button').onclick=()=>selectServer(origin)
    }
    field.oninput=()=>{confirmation.hidden=true;alert.textContent=''}
    form.onsubmit=e=>{
      e.preventDefault()
      const origin=backendAddress(field.value)
      if(origin)review(origin)
      else{
        confirmation.hidden=true
        alert.textContent='Введите адрес HTTPS с доменным именем, без пути и дополнительных параметров.'
      }
    }
    if(candidate)review(candidate)
    if($('#currentServer'))$('#currentServer').onclick=()=>{
      pendingInvite=''
      start()
    }
    if($('#forgetServer'))$('#forgetServer').onclick=()=>selectServer('')
  }

  function selectServer(origin){
    if(origin!==apiOrigin){
      session('')
      apiOrigin=origin
      session('')
      config=undefined
      search=''
    }
    pendingInvite=''
    try{
      if(origin)localStorage.setItem(addressKey,origin)
      else localStorage.removeItem(addressKey)
    }catch{}
    start()
  }

  const serverActions=()=>staticPages?'<section class="serverChoice"><small dir="ltr"></small> <button type="button" class="secondary" data-change-server>Сменить адрес</button></section>':''
  function bindServer(root){
    if(!staticPages)return
    const button=root.querySelector('[data-change-server]')
    if(!button)return
    root.querySelector('.serverChoice small').textContent=apiOrigin
    button.onclick=()=>connect(apiOrigin)
  }

  function welcome(mode='login'){
    if(!config?.ready&&setupKey!==null)mode='setup'
    if(!config?.ready&&mode!=='setup'){
      entry.innerHTML='<h2>Ожидаем настройки</h2><p>Руководитель должен настроить учётную запись в панели на рабочем компьютере.</p><button class="secondary">Проверить ещё раз</button>'+serverActions()
      bindServer(entry)
      entry.querySelector('button').onclick=start
      return
    }
    const login=mode==='login'
    const title={login:'Вход',register:'Регистрация менеджера',setup:'Настройка руководителя'}[mode]
    const submit={login:'Войти',register:'Зарегистрироваться',setup:'Создать учётную запись'}[mode]
    entry.innerHTML=`<h2>${title}</h2><form method="post">${nameInput(login)}${passwordInput(login)}
      <p role="alert"></p><button class="primary">${submit}</button></form>
      ${mode==='setup'?'':config.registration||!login?`<button class="toggle">${login?'Регистрация':'Вернуться ко входу'}</button>`:'<small>Для получения доступа обратитесь к руководителю.</small>'}
      ${serverActions()}`
    bindServer(entry)
    bindFields(entry)
    const toggle=entry.querySelector('.toggle')
    if(toggle)toggle.onclick=()=>welcome(login?'register':'login')
    entry.querySelector('form').onsubmit=async e=>{
      e.preventDefault()
      if(entry.inert)return
      const data=Object.fromEntries(new FormData(e.target))
      if(mode==='setup')data.key=setupKey
      entry.inert=true
      try{
        const result=await request('/api/'+mode,data)
        setupKey=null
        session(result.token)
        entry.replaceChildren()
        await start()
      }catch(error){entry.querySelector('[role=alert]').textContent=error.message}
      finally{entry.inert=false}
    }
  }

  async function start(){
    if(staticPages&&(!apiOrigin||pendingInvite)){connect(pendingInvite);return}
    entry.textContent='Загрузка…'
    try{
      if(token)await refresh()
      else{
        config=await request('/api/config')
        if(typeof config?.ready!=='boolean')throw Error('Сервер поручений недоступен.')
        if(config.ready)setupKey=null
        serverBot=config.bot!==false
        welcome()
      }
    }catch(error){
      if(entry.querySelector('form'))return
      if(staticPages&&!token){
        entry.innerHTML=`<h2>Работа с поручениями</h2>
          <p role="status">Общая очередь сейчас недоступна. Для неё требуется доступ к серверу филиала.</p>
          <button class="secondary">Подключиться к общей очереди</button>
          <section class="localPrompt">
            <small>Локальная очередь. Другие сотрудники её не видят. Используйте вымышленные данные.</small>
            <a class="primary" href="./local.html">Попробовать на этом устройстве</a>
          </section>`+serverActions()
        bindServer(entry)
      }else{
        entry.innerHTML='<p role="alert"></p><button class="secondary">Повторить</button>'
        entry.querySelector('p').textContent=error.message
      }
      entry.querySelector('button').onclick=start
      if(token){
        entry.insertAdjacentHTML('beforeend','<button id="leave">Выйти</button>'+serverActions())
        bindServer(entry)
      }
      if($('#leave'))$('#leave').onclick=logout
    }
  }

  async function logout(){
    const closing=request('/api/logout',{})
    reset()
    try{await closing}
    catch{notify('Вы вышли на этом устройстве. Сервер не подтвердил завершение сеанса.')}
  }

  // Bind async results to the dialog that initiated the operation.
  async function run(work,success){
    const inside=modal.querySelector('.inside')
    if(inside.inert)return
    inside.inert=true
    const error=inside.querySelector('#error')
    error.textContent=''
    try{
      const data=await work()
      if(inside.isConnected&&modal.open)success(data)
    }catch(e){error.textContent=e.message}
    finally{inside.inert=false}
  }

  function settings(){
    const theme=window.dispatcherTheme
    show('Настройки',`<h3>Тема оформления</h3>
      <div class="themes" role="group" aria-label="Тема оформления">
        ${Object.entries({auto:'Авто',light:'Светлая',dark:'Тёмная'}).map(([id,label])=>
          `<button data-theme-option="${id}" aria-pressed="${theme.mode===id}">${label}</button>`).join('')}
      </div>
      <p>В режиме «Авто» используется тема Telegram, а в браузере — тема устройства.</p>
      ${serverActions()}<button class="secondary" id="back">Вернуться в профиль</button>`)
    if(staticPages){
      bindServer(modal)
      $('[data-change-server]').onclick=()=>{modal.close();connect(apiOrigin)}
    }
    const buttons=modal.querySelectorAll('[data-theme-option]')
    for(const button of buttons)button.onclick=()=>{
      theme.choose(button.dataset.themeOption)
      for(const item of buttons)item.setAttribute('aria-pressed',item===button)
    }
    $('#back').onclick=profile
  }

  function profile(){
    const me=current()
    show('Профиль',`<div class="profile">${person(me)}</div>
      <button class="secondary" id="settings">Настройки</button>
      ${(!staticPages&&!localPC||me.linked||serverBot&&config)?`<section id="connection"><h3>Telegram</h3>
      <p>${me.linked?'Аккаунт привязан.':'Откройте личный чат с ботом по одноразовой ссылке. Она действует 10 минут. Никому её не передавайте.'}</p>
      <button class="secondary" id="binding">${me.linked?'Отключить Telegram':'Привязать Telegram'}</button></section>`:''}
      <div class="actions">${me.role==='lead'?'<button class="primary" id="staff">Сотрудники</button>':''}
      <button id="logout" class="red">Выйти</button></div>`)
    $('#settings').onclick=settings
    $('#logout').onclick=logout
    if($('#staff'))$('#staff').onclick=()=>{search='';run(()=>request('/api/admin'),admin)}
    if($('#binding'))$('#binding').onclick=()=>{
      if(me.linked){
        if(confirm('Отключить Telegram от вашего профиля?'))run(async()=>{
          await request('/api/unlink',{})
          await refresh()
        },profile)
      }else run(()=>request('/api/link',{}),({url})=>{
        if(!/^https:\/\/t\.me\//.test(url))throw Error('Не удалось получить ссылку.')
        const a=document.createElement('a')
        a.href=url
        a.rel='noopener noreferrer'
        a.target='_blank'
        a.textContent='Открыть Telegram'
        $('#binding').replaceWith(a)
      })
    }
  }

  const roleOptions=selected=>`<label>Роль<select name="role">${['manager','helper'].map(r=>
    `<option value="${r}" ${selected===r?'selected':''}>${roles[r]}</option>`).join('')}</select></label>`
  function change(data,question){
    if(!confirm(question))return
    run(async()=>{
      const result=await request('/api/admin',data)
      config={ready:true,registration:result.registration}
      refresh().catch(e=>notify(e.message))
      return result
    },result=>{
      if(data.type==='create')search=''
      admin(result,'Изменения сохранены')
    })
  }
  function editor(data,user){
    show(user?'Сброс пароля':'Добавить сотрудника',`<form method="post">
      ${user?`<b>${esc(user.name)}</b>`:nameInput(false)+roleOptions('manager')}
      ${passwordInput(false)}<footer><button type="button" id="back">Назад</button><button class="primary">${user?'Сбросить пароль':'Добавить'}</button></footer></form>`)
    bindFields(modal)
    $('#back').onclick=()=>admin(data)
    modal.querySelector('form').onsubmit=e=>{
      e.preventDefault()
      const fields=Object.fromEntries(new FormData(e.target))
      if(user)change({type:'password',id:user.id,...fields},`Сбросить пароль для ${user.name}? Все сеансы завершатся, Telegram будет отключён.`)
      else change({type:'create',...fields},`Добавить сотрудника ${fields.name} с ролью «${roles[fields.role]}»?`)
    }
  }
  function admin(data,status=''){
    const {users,registration}=data
    show('Сотрудники',`<button id="back">Вернуться в профиль</button><details id="groq">
      <summary>Распознавание Groq · ${data.speech?'вкл':'выкл'}</summary>
      <p>Сервер передаёт записи из бота и сайта в Groq для распознавания. До 30 запросов в час на сотрудника. Действуют также лимиты и тарифы вашего аккаунта Groq.</p>
      ${data.managed?'<small>Ключ задан на сервере. Изменить его здесь нельзя.</small>':`
        <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">Получить ключ Groq</a>
        <form method="post" autocomplete="off" class="actions">
          <label>Ключ API<input type="password" autocomplete="off" spellcheck="false" maxlength="144" placeholder="gsk_…" required></label>
          <button class="secondary">${data.speech?'Заменить ключ':'Подключить Groq'}</button>
          ${data.speech?'<button type="button" class="red" id="removeKey">Удалить ключ</button>':''}
        </form>`}
    </details><div class="actions"><button id="add" class="primary">Добавить сотрудника</button>
      ${data.registrationLocked?'':`<button id="registration" class="secondary" role="switch" aria-checked="${registration}">Самостоятельная регистрация · ${registration?'вкл':'выкл'}</button>`}</div>
      <p role="status">${status}</p>
      <input id="find" type="search" placeholder="Поиск по ФИО" aria-label="Поиск по ФИО"><div id="people"></div>`)
    $('#back').onclick=profile
    if(!data.managed){
      $('#groq form').onsubmit=e=>{
        e.preventDefault()
        const input=$('#groq input')
        const key=input.value.trim()
        if(!key)return
        change({type:'speech',key},'Сохранить ключ и разрешить передачу аудио в Groq?')
        input.value=''
      }
      if($('#removeKey'))$('#removeKey').onclick=()=>change({type:'speech',key:''},'Удалить ключ и отключить распознавание в Groq?')
    }
    $('#add').onclick=()=>editor(data)
    if($('#registration'))$('#registration').onclick=()=>change({type:'registration',registration:!registration},
      registration?'Закрыть самостоятельную регистрацию?':'Разрешить всем посетителям регистрироваться как менеджеры?')
    const find=$('#find')
    find.value=search
    find.oninput=()=>{
      search=find.value
      const list=users.filter(u=>u.name.toLowerCase().includes(search.trim().toLowerCase()))
      $('#people').innerHTML=list.map(u=>`<article>
        <div class="profile">${person(u)}</div>
        <small>${u.active?'Доступ открыт':'Доступ заблокирован'} · Telegram ${u.linked?'подключён':'не подключён'}</small>
        ${u.role==='lead'||u.id===current().id?'':`<div class="actions">
          ${roleOptions(u.role)}<button class="secondary" data-op="role">Изменить роль</button>
          <button data-op="password">Сбросить пароль</button>
          ${u.linked?'<button data-op="unlink">Отключить Telegram</button>':''}
          <button class="${u.active?'red':'secondary'}" data-op="active">${u.active?'Заблокировать':'Восстановить доступ'}</button></div>`}
        </article>`).join('')||'<p>Сотрудники не найдены</p>'
      $('#people').querySelectorAll('article').forEach((row,i)=>{
        const u=list[i],id=u.id
        row.onclick=e=>{
          const type=e.target.dataset.op
          if(type==='password')editor(data,u)
          if(type==='role'){
            const role=row.querySelector('select').value
            if(role!==u.role)change({type,id,role},`Назначить ${u.name} роль «${roles[role]}»?`)
          }
          if(type==='unlink')change({type,id},`Отключить Telegram для ${u.name}?`)
          if(type==='active')change({type,id,active:!u.active},u.active?
            `Заблокировать ${u.name}? Все сеансы завершатся, Telegram будет отключён.`:`Восстановить доступ для ${u.name}?`)
        }
      })
    }
    find.oninput()
  }
  return {request,start,profile}
}
