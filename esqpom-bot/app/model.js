export const categories = ['Паспорт','Копия УПД','Отгрузка','Другое']
function check(ok,msg='Действие недоступно') {
  if (!ok) throw Error(msg)
}
function clean(s,max,optional=false) {
  check(typeof s==='string' && (optional || s.trim()) && s.length<=max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(s) && (max!==40 || !/[\t\r\n]/.test(s)),
    'Проверьте поле. Допустимо до '+max+' символов.')
  return s.trim()
}
function identify(state,id) {
  const u=state.users.find(u=>u.id===id)
  check(u,'Нет доступа')
  return u
}
export function overdue(t,now) {return t.closed===null && t.due<now}
export function visible(state,userId) {
  const me=identify(state,userId)
  const tasks=state.tasks.filter(t=>me.role!=='manager'||t.author===userId)
  tasks.sort((a,b)=>a.closed!==null||b.closed!==null ?
    (b.closed??Infinity)-(a.closed??Infinity) :
    a.due-b.due || b.priority-a.priority || a.created-b.created)
  const actors=new Set(tasks.flatMap(t=>t.history.filter(h=>h.type!=='clear').map(h=>h.by)))
  const users=state.users.filter(u=>me.role!=='manager'||u.id===userId||(u.role!=='manager'&&actors.has(u.id)))
  const view=structuredClone({rev:state.rev,users,tasks})
  if(me.role==='manager')for(const t of view.tasks){
    t.peer=null
    for(const entry of t.history){
      if(['dispute','resolve','second'].includes(entry.type))entry.text=''
      if(entry.type==='clear'||!users.some(u=>u.id===entry.by))entry.by=null
    }
  }
  return view
}
function log(t,by,type,at,text='') {
  t.rev++
  t.history.push({by,type,at,text})
}
export function apply(state,userId,a,now) {
  const {role}=identify(state,userId)
  check(Number.isSafeInteger(now)&&now>0&&a,'Некорректный запрос')
  const s=structuredClone(state)
  const stale='Данные изменились. Откройте поручение заново.'
  const author=role==='manager'||role==='lead'
  if(a.type==='create'){
    check(author)
    check(a.rev===s.rev,stale)
    check(categories.includes(a.category),'Выберите категорию')
    check(Number.isSafeInteger(a.due)&&a.due>now&&a.due<=now+366*86400000,'Укажите будущий срок в пределах года')
    const t={id:'t'+(s.rev+1),rev:0,author:userId,category:a.category,
      action:clean(a.action??'',240,true),company:clean(a.company??'',160,true),
      number:clean(a.number,40),note:clean(a.note??'',800,true),due:a.due,
      created:now,started:null,closed:null,status:'new',peer:null,priority:0,history:[]}
    log(t,userId,a.type,now)
    s.tasks.push(t)
  }else{
    const t=s.tasks.find(t=>t.id===a.id)
    check(t&&(role!=='manager'||t.author===userId))
    check(a.rev===t.rev,stale)
    const helper=role==='helper', own=author&&t.author===userId
    let text=''
    switch(a.type){
      case 'take':
      case 'cancel':
        check(t.status==='new'&&(a.type==='take'?helper:own))
        if(t.peer){
          const p=s.tasks.find(x=>x.id===t.peer)
          p.peer=t.peer=null
          log(p,userId,'clear',now)
        }
        if(a.type==='take'){t.status='active'; t.started=now}
        else {t.status='cancelled';t.closed=now}
        break
      case 'ask':
        check(helper&&t.status==='active')
        text=clean(a.text,800)
        t.status='waiting'
        break
      case 'answer':
        check(own&&t.status==='waiting')
        text=clean(a.text,800)
        t.status='active'
        break
      case 'finish':
        check(helper&&t.status==='active')
        t.status='done'
        t.closed=now
        break
      case 'dispute':
      case 'resolve': {
        const p=s.tasks.find(x=>x.id===a.other)
        check(p&&p!==t&&t.due===p.due&&p.status==='new'&&t.status==='new')
        check(p.rev===a.otherRev,stale)
        if(a.type==='dispute'){
          check(helper&&!t.peer&&!p.peer)
          p.peer=t.id
          t.peer=p.id
        }else{
          check(role==='lead'&&t.peer===p.id&&p.peer===t.id)
          t.peer=p.peer=null
          t.priority=s.rev+1
        }
        text='№ '+p.number
        log(p,userId,a.type==='resolve'?'second':'dispute',now,'№ '+t.number)
        break
      }
      default: throw Error('Неизвестное действие')
    }
    log(t,userId,a.type,now,text)
  }
  s.rev++
  return s
}
