function queueOrder_(a,b) {
  return a.due-b.due || Number(b.first)-Number(a.first) || creationOrder_(a,b)
}

function creationOrder_(a,b) {
  return a.created-b.created || (a.id<b.id ? -1 : a.id>b.id ? 1 : 0)
}

function validField_(value,optional) {
  return typeof value==='string' && (optional || !!value.trim()) &&
    value.length<=180 && !/[\x00-\x1f\x7f-\x9f]/.test(value)
}

function validDetails_(item,now) {
  return item && typeof item.doc==='string' && /^[\p{L}\p{N}\/-]{1,32}$/u.test(item.doc) &&
    Number.isSafeInteger(item.due) && item.due>now && validField_(item.note,true)
}

function decide_(snapshot,input,ctx) {
  const out={tasks:[],drafts:[],removeDrafts:[],events:[],views:[]}
  const {tasks,drafts}=snapshot
  const {users,now,tz}=ctx
  const actor=String(input.userId), updateId=String(input.updateId)
  const {op,ref='',rev=0,text=''}=input
  const roleOf=id=>Object.prototype.hasOwnProperty.call(users,id) ? users[id]?.role : null
  const role=roleOf(actor)
  if (!['lead','manager','helper'].includes(role)) return out
  const author=role!=='helper'
  const recipient=target=>Object.keys(users).find(id=>roleOf(id)===target)
  function show(screen,data,to=actor) {
    if (to && roleOf(to)) out.views.push({to,screen,data})
    return out
  }
  const notice=(message='Действие недоступно. Откройте список заново.')=>show('notice',{text:message})
  const stale=()=>notice('Данные изменились. Откройте карточку заново.')
  const active=t=>['NEW','WORK','WAIT'].includes(t.status)
  const visible=(t,id)=>roleOf(id)==='helper' || roleOf(id)==='lead' || (roleOf(id)==='manager' && t.owner===id)
  const currentTasks=()=>out.tasks.length
    ? tasks.filter(t=>!out.tasks.some(p=>p.id===t.id)).concat(out.tasks)
    : tasks
  const peers=t=>t.status==='NEW'
    ? currentTasks().filter(p=>p.status==='NEW' && p.due===t.due)
    : []
  function actions(t,id) {
    const codes=[]
    const r=roleOf(id)
    if (r==='helper') {
      if (t.status==='WORK') codes.push('ask','done')
      if (t.status==='NEW') {
        codes.push('take')
        const group=peers(t)
        if (group.length>=2 && !group.some(p=>p.raised)) codes.push('raise')
      }
    }
    if (r==='lead' && t.status==='NEW' && t.raised && peers(t).filter(p=>p.raised).length===2)
      codes.push('first')
    if (id===t.owner && ['lead','manager'].includes(r)) {
      if (t.status==='NEW') codes.push('withdraw')
      if (t.status==='WAIT') codes.push('reply')
    }
    return codes
  }
  function card(t,to=actor) {
    if (visible(t,to)) show('card',{task:t,actions:actions(t,to)},to)
    return out
  }
  function change(t,patch,operation) {
    const next={...t,...patch,rev:t.rev+1}
    out.tasks.push(next)
    out.events.push({updateId,taskId:t.id,actorId:actor,at:now,op:operation,from:t.status,to:next.status})
    return next
  }
  function control(to,rows) {
    const open=rows.filter(active)
    const day=ms=>ctx.formatDue(ms,tz).split(/[ T]/)[0]
    const conflicts=[]
    const raised=open.filter(t=>t.status==='NEW' && t.raised).sort(creationOrder_)
    for (const due of new Set(raised.map(t=>t.due))) {
      const pair=raised.filter(t=>t.due===due)
      if (pair.length===2) conflicts.push(pair)
    }
    return show('control',{open:open.length,late:open.filter(t=>t.due<now).length,
      waiting:open.filter(t=>t.status==='WAIT').length,
      doneToday:rows.filter(t=>t.status==='DONE' && day(t.closed)===day(now)).length,conflicts},to)
  }
  if (typeof ref!=='string' || typeof text!=='string' || (op!=='text' && text) ||
      !Number.isSafeInteger(rev) || rev<0) return notice()
  const plain=!ref && !rev
  if (plain && ['start','help'].includes(op)) return show('home',{role})
  if (plain && op==='control' && role==='lead') return control(actor,tasks)
  const titles={mine:'Мои задачи',queue:'Очередь',waiting:'Ждут ответа',late:'Просроченные',all:'Все открытые'}
  if ((op==='mine' && author) || (role==='helper' && ['queue','waiting'].includes(op)) ||
      (role==='lead' && ['late','all'].includes(op))) {
    if (rev || (ref && !/^[1-9]\d*$/.test(ref))) return notice()
    const rows=tasks.filter(t=>{
      if (op==='mine') return t.owner===actor
      if (op==='queue') return ['WORK','NEW'].includes(t.status)
      if (op==='waiting') return t.status==='WAIT'
      return active(t) && (op==='all' || t.due<now)
    }).sort(queueOrder_)
    const page=Number(ref||1), pages=Math.max(1,Math.ceil(rows.length/5))
    if (page>pages) return notice()
    return show('list',{title:titles[op],items:rows.slice((page-1)*5,page*5),page,pages,op})
  }

  const d=drafts.find(row=>row.userId===actor && row.expires>now)
  const matches=d && d.id===ref && d.rev===rev
  function save(draft) {
    out.drafts.push(draft)
    const screen={KIND:'kind',INPUT:'input',CHECK:'check',ASK:'input',REPLY:'input'}[draft.step]
    return show(screen,{draft})
  }
  function begin(step,t) {
    if (d) return notice('Завершите текущий ввод или используйте /cancel.')
    return save({userId:actor,id:'D'+updateId,step,kind:'',doc:'',due:null,note:'',
      ref:t?.id||'',taskRev:t?.rev||0,rev:1,expires:now+1800000})
  }
  if (op==='new' && plain && author) return begin('KIND')
  if (op==='cancel' && d && (plain || matches)) {
    out.removeDrafts.push(actor)
    return notice('Ввод отменён.')
  }
  if (author && ['pass','upd','ship'].includes(op) && ctx.kinds[op] && matches && d.step==='KIND')
    return save({...d,kind:op,step:'INPUT',rev:d.rev+1})
  const invalid=()=>notice('Проверьте документ, будущий срок и заметку до 180 знаков.')
  if (author && op==='text' && plain && d?.step==='INPUT') {
    if (!text.trim() || /[\x00-\x1f\x7f-\x9f]/.test(text)) return invalid()
    const details=ctx.parseDue(text,now,tz)
    if (!validDetails_(details,now)) return invalid()
    return save({...d,doc:details.doc,due:details.due,note:details.note,step:'CHECK',rev:d.rev+1})
  }
  if (author && op==='confirm' && matches && d.step==='CHECK') {
    if (!validDetails_(d,now) || !ctx.kinds[d.kind]) return notice('Срок или данные неверны. Используйте /cancel и /new.')
    const id='T'+updateId
    if (tasks.some(t=>t.id===id)) return stale()
    const t=change({id,owner:actor,kind:d.kind,doc:d.doc,due:d.due,note:d.note,status:'',rev:0,
      created:now,started:null,closed:null,question:'',answer:'',raised:false,first:false},{status:'NEW'},op)
    out.removeDrafts.push(actor)
    card(t)
    return card(t,recipient('helper'))
  }

  const entering=op==='text' && plain && ['ASK','REPLY'].includes(d?.step)
  const action=entering ? d.step.toLowerCase() : op
  const t=tasks.find(row=>row.id===(entering?d.ref:ref))
  if (!t || !visible(t,actor)) return notice()
  if (op==='open') return card(t)
  if (t.rev!==rev && ((op==='take' && role==='helper') ||
      (op==='withdraw' && author && t.owner===actor))) {
    const status={NEW:'Новое',WORK:'В работе',WAIT:'Ожидает ответа',DONE:'Готово',CANCELLED:'Отменено'}
    return notice('Задача изменилась. Текущий статус — '+status[t.status]+'.')
  }
  if (!actions(t,actor).includes(action)) return notice()
  if (t.rev!==(entering?d.taskRev:rev)) return stale()
  if (entering) {
    if (!validField_(text,false)) return notice('Введите текст от 1 до 180 знаков без управляющих символов.')
    const ask=action==='ask'
    const next=change(t,ask?{status:'WAIT',question:text,answer:''}:{status:'WORK',answer:text},action)
    out.removeDrafts.push(actor)
    card(next)
    return card(next,ask?t.owner:recipient('helper'))
  }
  if (op==='ask' || op==='reply') return begin(op.toUpperCase(),t)
  const group=peers(t)
  if (op==='raise') {
    const other=group.filter(p=>p.id!==t.id).sort(creationOrder_)[0]
    const next=change(t,{raised:true},op)
    change(other,{raised:true},op)
    card(next)
    return control(recipient('lead'),currentTasks())
  }
  if (op==='first') {
    const next=change(t,{raised:false,first:true},op)
    for (const p of group)
      if (p.id!==t.id && (p.raised || p.first)) change(p,{raised:false,first:false},op)
    card(next)
    return card(next,recipient('helper'))
  }
  if (t.raised) {
    for (const p of group) if (p.id!==t.id && p.raised) change(p,{raised:false},op)
  }
  const patch=op==='take'?{status:'WORK',started:now}:
    {status:op==='withdraw'?'CANCELLED':'DONE',closed:now}
  const next=change(t,{...patch,raised:false,first:false},op)
  card(next)
  if (op==='done') card(next,t.owner)
  if (op==='withdraw') card(next,recipient('helper'))
  return out
}
