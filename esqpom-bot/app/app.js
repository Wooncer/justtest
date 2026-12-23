import {review} from './review.js'
import {quickDue,localFields,taskFilter} from './tasks.js'
import {account,setup} from './account.js'
import {openVoice} from './voice.js'
const categories=['Паспорт','Копия УПД','Отгрузка','Другое']
const overdue=(t,now)=>t.closed===null&&t.due<now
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
let page='list',filter='all',view,me,tg,toastTimer,version=0
const user=id=>view.users.find(u=>u.id===id)
const task=id=>view.tasks.find(t=>t.id===id)
const avatar=u=>`<span class="avatar ${esc(u.role)}">${esc(u.name.split(' ').slice(0,2).map(x=>x[0]).join(''))}</span>`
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
  if(!view)return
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
  $('#profile').setAttribute('aria-label','Профиль. '+me.name+', '+roles[me.role])
  $('#voice').hidden=!view.voice||me.role==='helper'
  $('h1').textContent=sections[page]
  $('#date').innerHTML=icon('calendar')+fmt(now,{weekday:'long',day:'numeric',month:'long'})
  $('#mic').hidden=$('#create').hidden=me.role==='helper'
  $('#stats').innerHTML=Object.entries(metrics).map(([k,[i,label]])=>
    `<button data-metric="${k}" class="${k}" aria-pressed="${filter===k&&k!=='all'}"><span>${icon(i)}</span><div>${label}<strong>${counts[k].length}</strong></div></button>`).join('')
  $('#tabs').innerHTML=Object.entries(choices).filter(([k])=>!['late','today'].includes(k)||filter===k).map(([k,v])=>
    `<button data-filter="${k}" aria-pressed="${filter===k}">${v} <b>${subset(k).length}</b></button>`).join('')
  const q=$('#search').value
  $('#resetSearch').hidden=!q
  const rows=subset(filter).filter(taskFilter(q,user))
  $('#queue').innerHTML=rows.length?`<div class="grid heading"><span>Поручение</span><span>Автор</span><span>Срок ${page==='archive'?'':'↑'}</span><span>Статус</span></div>`+rows.map(row).join(''):
    `<div class="empty">${icon(q?'search':'done')}<h3>${q?'Ничего не найдено':'Здесь пока нет поручений'}</h3><button data-clear>Показать все открытые</button></div>`
}
function badge(t){return `<span class="badge ${esc(t.status)}">${statuses[t.status]}</span>`}
const docNumber=t=>(t.number==='Без номера'?'':'№ ')+esc(t.number)
function row(t){
  const late=overdue(t,Date.now())
  const u=user(t.author),i=categories.indexOf(t.category)
  return `<button class="grid row" data-task="${esc(t.id)}">
    <span class="subject"><span class="pic c${i}">${icon(['file','copy','truck','more'][i])}</span><span><span class="rowTitle">${esc(t.action||t.category)}</span>${t.company?'<small class="company">'+esc(t.company)+'</small>':''}<small>${t.action?esc(t.category)+' · ':''}${docNumber(t)}</small></span>${t.peer?'<span class="flag" title="Нужно выбрать приоритет">'+icon('flag')+'</span>':''}</span>
    <span class="author">${avatar(u)}${esc(u.name)}</span>
    <span class="due ${late?'expired':''}">${late?'<strong>Просрочено</strong>':''}${dateText(t.due)}, ${time(t.due)}</span>
    ${badge(t)}${icon('right')}</button>`
}
$('#mic').innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v4m-4 0h8"/></svg>'
$('#create').innerHTML=icon('plus')+'Новое поручение'
$('#searchBox').insertAdjacentHTML('afterbegin',icon('search'))
$('#search').oninput=render
$('#resetSearch').innerHTML=icon('close')
$('#resetSearch').onclick=()=>{
  $('#search').value=''
  render()
  $('#search').focus()
}
$('#refresh').innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/></svg>'
const modal=$('dialog')
let opener
function show(title,body){
  if(!modal.open)opener=document.activeElement
  modal.innerHTML=`<div class="modalHead"><h2 id="modalTitle">${title}</h2><button aria-label="Закрыть" data-close>${icon('close')}</button></div><div class="inside">${body}<p id="error" role="alert"></p></div>`
  if(!modal.open)modal.showModal()
  modal.scrollTop=0
  tg?.BackButton?.show()
  if(modal.querySelector('.review'))modal.querySelector('[data-close]').focus()
  else modal.querySelector('[autofocus],input,textarea')?.focus()
}
modal.onclose=()=>{
  if(modal.open)return
  modal.replaceChildren()
  updateBack()
  const target=opener?.dataset.task
  const to=target?$(`[data-task="${CSS.escape(target)}"]`)||$('#search'):opener
  to?.focus({preventScroll:true})
}
const footer=label=>`<footer><button type="button" data-close>Отмена</button><button class="primary">${label}</button></footer>`
function create(fields,voiceVersion,raw,recording){
  if(fields)return review({fields,raw,recording,timezone:view.timezone,categories,show,modal,
    save:action=>commit({...action,rev:view.rev,voiceVersion})})
  const rev=view.rev
  const d=new Date(Date.now()+3600000)
  const local=localFields(d)
  show('Новое поручение',`<form>
    <label>Номер документа<input name="number" maxlength="40" placeholder="Например, 001234" required autofocus></label>
    <label>Категория<select name="category" required>${categories.map(c=>'<option>'+c+'</option>').join('')}</select></label>
    <div class="quick" role="group" aria-label="Быстрый выбор срока">
      <button type="button" data-due="one">Через час</button>
      <button type="button" data-due="two">Через 2 часа</button>
      <button type="button" data-due="tomorrow">Завтра в 10:00</button>
    </div>
    <div class="dates"><label>Дата<input type="date" name="date" value="${local.date}" required></label><label>Время<input type="time" name="time" value="${local.time}" required></label></div>
    <small>Местное время · ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}</small>
    <label>Заметка<textarea name="note" maxlength="800" placeholder="Что нужно сделать?"></textarea></label>
    ${footer('Создать поручение')}</form>`)
  const form=modal.querySelector('form')
  form.querySelectorAll('[data-due]').forEach(button=>button.onclick=()=>{
    const next=localFields(quickDue(button.dataset.due))
    form.elements.date.value=next.date
    form.elements.time.value=next.time
  })
  form.onsubmit=e=>{
    e.preventDefault()
    const {number,category,date,time,note}=Object.fromEntries(new FormData(e.target))
    commit({type:'create',rev,number,category,note,due:+new Date(date+'T'+time)})
  }
}
async function commit(action){
  const inside=modal.querySelector('.inside')
  if(inside.inert)return
  inside.inert=true
  try{
    const data=await request('/api/action',action)
    version++
    accept(data)
    if(!inside.isConnected||!modal.open)return
    modal.close()
    if(action.type==='create')navigate('list')
    else render()
    notify(action.type==='create'?'Поручение создано':'Изменения сохранены')
  }catch(e){
    inside.querySelector('#error').textContent=e.message
    inside.querySelector('#error').scrollIntoView({block:'nearest'})
    if(e.status===409||!e.status){
      background()
      if(action.type==='create'&&!e.status){
        inside.querySelector('form button.primary').dataset.uncertain='true'
        inside.querySelector('form button.primary').disabled=true
        inside.querySelector('#error').textContent+=' Проверьте очередь перед повторным созданием.'
      }
    }
  }finally{inside.inert=false}
}
function detail(t){
  const snapshot=view.tasks
  const own=t.author===me.id, helper=me.role==='helper'
  const action=(a,label,cls='primary')=>`<button class="${cls}" data-action="${a}">${label}</button>`
  const summary=x=>esc(x.category)+' '+docNumber(x)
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
      if(!t.peer&&collision.length)controls+=`<section class="conflict">Совпадают сроки<select id="pair">${collision.map(p=>`<option value="${esc(p.id)}">${summary(p)}</option>`).join('')}</select>${action('dispute','Запросить приоритет','secondary')}</section>`
    }
  }
  if(t.status==='active'&&helper)controls+=action('finish','Завершить')+action('ask','Задать вопрос','secondary')
  if(t.status==='waiting'&&own)controls+=action('answer','Ответить')
  show(summary(t),`${badge(t)}
    ${t.action?'<h3>'+esc(t.action)+'</h3>':''}
    ${t.company?'<p class="company">'+esc(t.company)+'</p>':''}
    <p>Автор · ${esc(user(t.author).name)}</p><p class="${overdue(t,Date.now())?'expired':''}">${overdue(t,Date.now())?'Просрочено':'Срок'} · ${day(t.due)}, ${time(t.due)}</p>
    <p class="note">${esc(t.note)}</p><div class="actions">${controls}</div>
    <h3>История</h3>${t.history.slice().reverse().map(e=>`<article><b>${verbs[e.type]}</b><small>${e.by?esc(user(e.by).name)+' · ':''}${day(e.at)}, ${time(e.at)}</small><div class="note">${esc(e.text)}</div></article>`).join('')}`)
  modal.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>{
    const type=b.dataset.action,a={type,id:t.id,rev:t.rev}
    if(type==='ask'||type==='answer'){
      show(b.textContent,`<form><label>${summary(t)}<textarea autofocus required maxlength="800" name="message"></textarea></label>${footer('Отправить')}</form>`)
      modal.querySelector('form').onsubmit=e=>{e.preventDefault();commit({...a,text:e.target.elements.message.value})}
    }else if(type==='cancel'){
      show('Отменить поручение?',`<form>${summary(t)}${footer('Да, отменить')}</form>`)
      modal.querySelector('form').onsubmit=e=>{e.preventDefault();commit(a)}
    }else if(['dispute','resolve','other'].includes(type)){
      const p=snapshot.find(x=>x.id===(t.peer||$('#pair').value))
      commit(type==='other'?{type:'resolve',id:p.id,rev:p.rev,other:t.id,otherRev:t.rev}:{...a,other:p.id,otherRev:p.rev})
    }else commit(a)
  })
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b||b.closest('#voiceDialog'))return
  const d=b.dataset
  if('close'in d)modal.close()
  if(d.task)detail(task(d.task))
  if(d.page){navigate(d.page);$(`[data-page=${page}]`).focus({preventScroll:true})}
  if(d.metric){navigate(d.metric==='today'?'archive':'list',d.metric);$(`[data-metric=${d.metric}]`).focus({preventScroll:true})}
  if(d.filter){filter=d.filter;render();$(`[data-filter="${filter}"]`).focus({preventScroll:true})}
  if('clear'in d)navigate('list')
  if(b.id==='create')create()
  if(b.id==='profile')profile()
  if(b.id==='refresh')background(true)
  if(['voice','mic'].includes(b.id))openVoice({request,refresh,create,local:b.id==='mic',cloud:view.speech===true,localOnly:view.localOnly===true})
})
const {request,start,profile}=account({refresh,clear,show,modal,notify,person,roles,esc,current:()=>me})
function clear(){
  version++
  me=view=null
  page='list'
  filter='all'
  modal.close()
  modal.replaceChildren()
  $('#voiceDialog')?.close()

  $('aside').hidden=$('main').hidden=true
  $('#access').hidden=false
  $('#search').value=''
  $('#profile').removeAttribute('aria-label')
  for(const q of ['#queue','#stats','#tabs','#profile','nav','#toast','#entry'])$(q).replaceChildren()
}
function accept(data){
  const changed=me&&me.role!==data.me.role
  const relink=me&&me.linked!==data.me.linked&&modal.open&&$('#connection')
  if(changed){
    modal.close()
    $('#voiceDialog')?.close()
    page='list'
    filter='all'
  }
  view=data
  me=data.me
  $('#entry').replaceChildren()
  $('#access').hidden=true
  $('main').hidden=$('aside').hidden=false
  const focused=document.activeElement
  const selector=['task','page','metric','filter'].find(k=>focused.dataset[k])
  render()
  if(selector)$('[data-'+selector+'="'+CSS.escape(focused.dataset[selector])+'"]')?.focus({preventScroll:true})
  if(relink&&!changed)profile()
}
async function refresh(){
  const stamp=++version
  const data=await request('/api/state')
  if(stamp===version)accept(data)
}
async function background(manual=false){
  if(!me||document.hidden)return
  try{
    await refresh()
    if(manual)notify('Очередь обновлена')
  }catch(e){notify(e.message)}
}
window.addEventListener('focus',()=>background())
document.addEventListener('visibilitychange',()=>background())
setInterval(background,30000)
function updateBack(){
  if(document.querySelector('dialog[open]'))tg?.BackButton?.show()
  else tg?.BackButton?.hide()
}
new MutationObserver(updateBack).observe(document.body,{attributes:true,attributeFilter:['open'],childList:true,subtree:true})
start()
function telegram(){
  tg=window.Telegram?.WebApp
  if(!tg)return
  window.dispatcherTheme.connect(tg)
  const viewport=()=>{if(tg.viewportHeight)document.documentElement.style.setProperty('--height',tg.viewportHeight+'px')}
  viewport()
  tg.onEvent?.('viewportChanged',viewport)
  tg.BackButton?.onClick(()=>($('#voiceDialog[open]')||modal).close())
  updateBack()
  tg.ready()
  tg.expand()
}
if(!setup&&/[#&]tgWebApp(?:Data|Version|Platform)=/.test(location.hash)){
  const sdk=document.createElement('script')
  sdk.src='https://telegram.org/js/telegram-web-app.js'
  sdk.onload=telegram
  document.head.append(sdk)
}
