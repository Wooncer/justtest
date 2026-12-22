import {seed,visible,apply,categories,overdue} from './model.js'
const $=q=>document.querySelector(q)
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const paths={
 list:'M9 6h12M9 12h12M9 18h12M3 5l1 1 2-2M3 11l1 1 2-2M3 17l1 1 2-2',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
 chat:'M21 14a4 4 0 0 1-4 4H9l-6 4V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4zM8 9h8M8 13h5',
 flag:'M5 22V4c6-5 9 4 16-1v11c-7 5-10-4-16 1',
 archive:'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
 plus:'M12 5v14M5 12h14',right:'m9 6 6 6-6 6',swap:'m8 9 4-4 4 4M8 15l4 4 4-4',
 search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
 close:'m6 6 12 12M6 18 18 6',
 done:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7',
 warn:'M10 4 2 18q-1 3 2 3h16q3 0 2-3L14 4q-2-3-4 0zM12 9v4m0 4h.01',
 file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
 copy:'M8 8h12v13H8zM15 5V3H4v13h1',
 truck:'M2 17V5h13v12H9m-6 0H2m13-9h4l3 5v4h-1m-5 0h-1M8 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0m13 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 more:'M5 12h.2M12 12h.2M19 12h.2',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9h.01',
 calendar:'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4'
}
const icon=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${k==='more'?4:1.75}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`
const fmt=(n,opts)=>new Date(n).toLocaleString('ru-RU',opts)
const day=n=>fmt(n,{day:'numeric',month:'short',...(new Date(n).getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})})
const time=n=>fmt(n,{hour:'2-digit',minute:'2-digit'})
const same=(n,b)=>new Date(n).toDateString()===new Date(b).toDateString()
function dateText(n){
  const next=new Date()
  next.setDate(next.getDate()+1)
  return same(n,Date.now())?'Сегодня':same(n,next)?'Завтра':day(n)
}
const roles={lead:'Руководитель',manager:'Менеджер',helper:'Помощница'}
const statuses={new:'Новое',active:'В работе',waiting:'Ждёт ответа',done:'Выполнено',cancelled:'Отменено'}
const verbs={create:'Создано',take:'Взято в работу',cancel:'Отменено',ask:'Вопрос',answer:'Ответ',finish:'Выполнено',dispute:'Запрошен приоритет',resolve:'В первую очередь',second:'Во вторую очередь',clear:'Спор снят'}
const key='dispatcher.demo.v1'
let state,uid='lead',persistent=true,page='list',filter='all',view,me,tg,toastTimer
function read(){
  try{return JSON.parse(localStorage.getItem(key))}
  catch{persistent=false}
}
function save(){
  try{localStorage.setItem(key,JSON.stringify(state))}
  catch{persistent=false}
}
// Demo-only adapter. A live implementation must supply server-filtered views and server-authorized mutations.
const demo={
  load(){return visible(state,uid)},
  commit(action){
    if(persistent){
      const latest=read()
      if(latest&&latest.rev!==state.rev){state=latest;render();throw Error('Очередь обновилась. Откройте форму заново.')}
    }
    state=apply(state,uid,action,Date.now())
    save()
  }
}
state=read()
if(!state){state=seed(Date.now());save()}
window.addEventListener('storage',e=>{
  if(e.key===key&&e.newValue){
    state=read()||state
    modal.close()
    render()
    notify('Очередь обновлена в другой вкладке')
  }
})
const user=id=>view.users.find(u=>u.id===id)
const task=id=>view.tasks.find(t=>t.id===id)
const avatar=u=>`<span class="avatar ${u.id}">${esc(u.name.split(' ').map(x=>x[0]).join(''))}</span>`
const person=u=>avatar(u)+'<span>'+esc(u.name)+'<small>'+roles[u.role]+'</small></span>'
function notify(message){
  clearTimeout(toastTimer)
  $('#toast').textContent=message
  toastTimer=setTimeout(()=>$('#toast').textContent='',2900)
}
const sections={list:'Поручения',chat:'Уточнения',flag:'Приоритет',archive:'Архив'}
const tabs={all:'Все',new:'Новые',active:'В работе',waiting:'Ждут ответа'}
const metrics={all:['list','Открытые'],active:['clock','В работе'],late:['warn','Просрочено'],today:['done','Готово сегодня']}
function navigate(p,f='all'){
  page=p
  filter=f
  $('#search').value=''
  render()
  window.scrollTo(0,0)
}
function render(){
  view=demo.load()
  me=user(uid)
  const {tasks}=view, now=Date.now()
  const opened=tasks.filter(t=>!t.closed)
  const groups={list:opened,chat:opened.filter(t=>t.status==='waiting'),flag:opened.filter(t=>t.peer),archive:tasks.filter(t=>t.closed)}
  const counts={all:opened,active:opened.filter(t=>t.status==='active'),late:opened.filter(t=>overdue(t,now)),today:tasks.filter(t=>t.status==='done'&&same(t.closed,now))}
  const selected=groups[page]
  const choices=page==='archive'?{all:'Все',done:'Выполнены',cancelled:'Отменены',today:'Готово сегодня'}:page==='list'?{...tabs,late:'Просрочены'}:{}
  const subset=k=>k==='all'?selected:counts[k]||selected.filter(t=>t.status===k)
  $('nav').innerHTML=Object.entries(sections).filter(([k])=>k!=='flag'||me.role!=='manager').map(([k,v])=>
    `<button title="${v}" data-page="${k}" aria-current="${page===k?'page':'false'}">${icon(k)}${v}${k!=='archive'&&groups[k].length?`<b>${groups[k].length/(k==='flag'?2:1)}</b>`:''}</button>`).join('')
  $('#profile').innerHTML=person(me)+icon('swap')
  $('#profile').setAttribute('aria-label','Сменить демо-профиль. '+me.name+', '+roles[me.role])
  $('#hint').textContent=(persistent?'Без синхронизации. ':'Без сохранения. ')+'Не вводите рабочие данные.'
  $('h1').textContent=sections[page]
  $('#date').innerHTML=icon('calendar')+fmt(now,{weekday:'long',day:'numeric',month:'long'})
  $('#create').hidden=me.role==='helper'
  $('#stats').innerHTML=Object.entries(metrics).map(([k,[i,label]])=>
    `<button data-metric="${k}" class="${k}" aria-pressed="${filter===k&&k!=='all'}"><span>${icon(i)}</span><div>${label}<strong>${counts[k].length}</strong></div></button>`).join('')
  $('#tabs').innerHTML=Object.entries(choices).filter(([k])=>!['late','today'].includes(k)||filter===k).map(([k,v])=>
    `<button data-filter="${k}" aria-pressed="${filter===k}">${v} <b>${subset(k).length}</b></button>`).join('')
  const q=$('#search').value.trim().toLowerCase().replace(/^№\s*/,'')
  const rows=subset(filter).filter(t=>[t.number,t.category,user(t.author).name].some(s=>s.toLowerCase().includes(q)))
  $('#queue').innerHTML=rows.length?`<div class="grid heading"><span>Поручение</span><span>Автор</span><span>Срок ${page==='archive'?'':'↑'}</span><span>Статус</span></div>`+rows.map(row).join(''):
    `<div class="empty">${icon(q?'search':'done')}<h3>${q?'Ничего не найдено':'Здесь пока нет поручений'}</h3><button data-clear>Показать все открытые</button></div>`
}
function badge(t){return `<span class="badge ${t.status}">${statuses[t.status]}</span>`}
function row(t){
  const u=user(t.author),i=categories.indexOf(t.category)
  return `<button class="grid row" data-task="${t.id}">
    <span class="subject"><span class="pic c${i}">${icon(['file','copy','truck','more'][i])}</span><span>${esc(t.category)}<small>№ ${esc(t.number)}</small></span>${t.peer?'<span class="flag" title="Нужно выбрать приоритет">'+icon('flag')+'</span>':''}</span>
    <span class="author">${avatar(u)}${esc(u.name)}</span>
    <span class="due ${overdue(t,Date.now())?'expired':''}">${dateText(t.due)}, ${time(t.due)}</span>
    ${badge(t)}${icon('right')}</button>`
}
$('#create').innerHTML=icon('plus')+'Новое поручение'
$('#searchBox').insertAdjacentHTML('afterbegin',icon('search'))
$('#search').oninput=render
$('#demo').innerHTML=icon('info')+'Демо'
const modal=$('dialog')
let opener
function show(title,body){
  if(!modal.open)opener=document.activeElement
  modal.innerHTML=`<div class="modalHead"><h2 id="modalTitle">${title}</h2><button aria-label="Закрыть" data-close>${icon('close')}</button></div><div class="inside">${body}<p id="error" role="alert"></p></div>`
  if(!modal.open)modal.showModal()
  modal.scrollTop=0
  tg?.BackButton?.show()
  modal.querySelector('[autofocus],input,textarea')?.focus()
}
modal.onclose=()=>{
  tg?.BackButton?.hide()
  const target=opener?.dataset.task
  const to=target?$(`[data-task="${target}"]`)||$('#search'):opener
  to?.focus({preventScroll:true})
}
const footer=label=>`<footer><button type="button" data-close>Отмена</button><button class="primary">${label}</button></footer>`
function create(){
  const rev=view.rev
  const d=new Date(Date.now()+3600000)
  const local=new Date(+d-d.getTimezoneOffset()*60000).toISOString()
  show('Новое поручение',`<form>
    <small>Демо без синхронизации. Не вводите рабочие данные.</small><label>Номер документа<input name="number" maxlength="40" placeholder="Например, 001234" required autofocus></label>
    <label>Категория<select name="category">${categories.map(c=>'<option>'+c+'</option>').join('')}</select></label>
    <div class="dates"><label>Дата<input type="date" name="date" value="${local.slice(0,10)}" required></label><label>Время<input type="time" name="time" value="${local.slice(11,16)}" required></label></div>
    <small>Местное время · ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}</small>
    <label>Заметка<textarea name="note" maxlength="800" placeholder="Что нужно сделать?"></textarea></label>
    ${footer('Создать поручение')}</form>`)
  $('form').onsubmit=e=>{
    e.preventDefault()
    const {number,category,date,time,note}=Object.fromEntries(new FormData(e.target))
    commit({type:'create',rev,number,category,note,due:+new Date(date+'T'+time)})
  }
}
function commit(action){
  try{
    demo.commit(action)
    modal.close()
    if(action.type==='create')navigate('list')
    else render()
    notify(action.type==='create'?'Поручение создано':'Изменения сохранены')
  }catch(e){$('#error').textContent=e.message}
}
function detail(t){
  const own=t.author===uid, helper=me.role==='helper'
  const action=(a,label,cls='primary')=>`<button class="${cls}" data-action="${a}">${label}</button>`
  const summary=x=>esc(x.category)+' № '+esc(x.number)
  const collision=view.tasks.filter(x=>x.id!==t.id&&x.status==='new'&&!x.peer&&x.due===t.due)
  let controls=''
  if(t.peer){
    const p=task(t.peer)
    controls=`<section class="conflict">Одинаковый срок с поручением <b>${summary(p)}</b> · ${esc(user(p.author).name)}${me.role==='lead'?'<h3>Какое выполнить первым?</h3>'+action('resolve',summary(t))+action('other',summary(p),'secondary'):'<p>Ожидается решение руководителя</p>'}</section>`
  }
  if(t.status==='new'){
    if(own)controls+=action('cancel','Отменить поручение','red')
    if(helper){
      controls+=action('take','Взять в работу')
      if(!t.peer&&collision.length)controls+=`<section class="conflict">Совпадают сроки<select id="pair">${collision.map(p=>`<option value="${p.id}">${summary(p)}</option>`).join('')}</select>${action('dispute','Запросить приоритет','secondary')}</section>`
    }
  }
  if(t.status==='active'&&helper)controls+=action('finish','Завершить')+action('ask','Задать вопрос','secondary')
  if(t.status==='waiting'&&own)controls+=action('answer','Ответить')
  show(summary(t),`${badge(t)}
    <p>Автор · ${esc(user(t.author).name)}</p><p class="${overdue(t,Date.now())?'expired':''}">Срок · ${day(t.due)}, ${time(t.due)}</p>
    <p class="note">${esc(t.note)}</p><div class="actions">${controls}</div>
    <h3>История</h3>${t.history.slice().reverse().map(e=>`<article><b>${verbs[e.type]}</b><small>${e.by?esc(user(e.by).name)+' · ':''}${day(e.at)}, ${time(e.at)}</small><div class="note">${esc(e.text)}</div></article>`).join('')}`)
  modal.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>{
    const type=b.dataset.action,a={type,id:t.id,rev:t.rev}
    if(type==='ask'||type==='answer'){
      show(b.textContent,`<form><label>${summary(t)}<textarea autofocus required maxlength="800" name="message"></textarea></label>${footer('Отправить')}</form>`)
      $('form').onsubmit=e=>{e.preventDefault();commit({...a,text:e.target.elements.message.value})}
    }else if(type==='cancel'){
      show('Отменить поручение?',`<form>${summary(t)}${footer('Да, отменить')}</form>`)
      $('form').onsubmit=e=>{e.preventDefault();commit(a)}
    }else if(['dispute','resolve','other'].includes(type)){
      const p=task(t.peer||$('#pair').value)
      commit(type==='other'?{type:'resolve',id:p.id,rev:p.rev,other:t.id,otherRev:t.rev}:{...a,other:p.id,otherRev:p.rev})
    }else commit(a)
  })
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b)return
  const d=b.dataset
  if('close'in d)modal.close()
  if(d.task)detail(task(d.task))
  if(d.page){navigate(d.page);$(`[data-page=${page}]`).focus({preventScroll:true})}
  if(d.metric){navigate(d.metric==='today'?'archive':'list',d.metric);$(`[data-metric=${d.metric}]`).focus({preventScroll:true})}
  if(d.filter){filter=d.filter;render();$(`[data-filter="${filter}"]`).focus({preventScroll:true})}
  if('clear'in d)navigate('list')
  if(b.id==='create')create()
  if(b.id==='profile')show('Демо-профиль',state.users.map(u=>`<button class="profile" data-uid="${u.id}">${person(u)}${u.id===uid?icon('done'):''}</button>`).join(''))
  if(d.uid){uid=d.uid;modal.close();navigate('list')}
  if(b.id==='demo')show('Демо',`<p>Данные вымышлены. ${persistent?'Изменения хранятся только в этом браузере.':'Хранилище недоступно. После перезагрузки изменения исчезнут.'} Синхронизации между устройствами нет. Не вводите рабочие данные.</p><button id="reset" class="red">Сбросить демо</button>`)
  if(b.id==='reset'){
    show('Сбросить демо?',`<form>Все изменения на этом устройстве будут удалены.${footer('Сбросить')}</form>`)
    $('form').onsubmit=e=>{e.preventDefault();state=seed(Date.now());save();uid='lead';modal.close();navigate('list')}
  }
})
render()
setInterval(()=>{
  if(modal.open)return
  const focused=document.activeElement
  const selector=['task','page','metric','filter'].find(k=>focused.dataset[k])
  render()
  if(selector)$(`[data-${selector}="${focused.dataset[selector]}"]`)?.focus({preventScroll:true})
},30000)
function telegram(){
  tg=window.Telegram?.WebApp
  if(!tg)return
  const theme=()=>{document.documentElement.dataset.theme=tg.colorScheme}
  const viewport=()=>{if(tg.viewportHeight)document.documentElement.style.setProperty('--height',tg.viewportHeight+'px')}
  theme();viewport()
  tg.onEvent?.('themeChanged',theme)
  tg.onEvent?.('viewportChanged',viewport)
  tg.BackButton?.onClick(()=>modal.close())
  if(modal.open)tg.BackButton?.show()
  else tg.BackButton?.hide()
  tg.ready()
  tg.expand()
}
if(window.Telegram?.WebApp)telegram()
else if(/[#&]tgWebApp(?:Data|Version|Platform)=/.test(location.hash)){
  const sdk=document.createElement('script')
  sdk.src='https://telegram.org/js/telegram-web-app.js'
  sdk.onload=telegram
  document.head.append(sdk)
}
