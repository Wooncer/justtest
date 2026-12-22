export const categories = ['Паспорт','Копия УПД','Отгрузка','Другое']
const profiles = [
  ['lead','lead','Андрей Волков'], ['helper','helper','Анна Орлова'],
  ['m1','manager','Максим Соколов'], ['m2','manager','Елена Морозова'],
  ['m3','manager','Илья Кузнецов'], ['m4','manager','Ольга Лебедева']
].map(([id,role,name])=>({id,role,name}))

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
  const users=state.users.filter(u=>me.role!=='manager'||u.id===userId||u.role!=='manager')
  const view=structuredClone({rev:state.rev,users,tasks})
  if(me.role==='manager')for(const t of view.tasks){
    t.peer=null
    for(const entry of t.history){
      if(['dispute','resolve','second'].includes(entry.type))entry.text=''
      if(entry.type==='clear')entry.by=null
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
export function seed(now) {
  let s={users:structuredClone(profiles),rev:0,tasks:[]}
  const rows=[
    ['m2',0,'018452',-47,'Паспорт на партию насосов НЦ-32. Приложить к заказу.','active'],
    ['m1',1,'018463',-12,'Нужна подписанная копия для бухгалтерии.','waiting'],
    ['m3',2,'018471',45,'Подготовить комплект к самовывозу со склада № 2.','dispute'],
    ['m4',0,'018475',45,'Приложить паспорт к отгрузочным документам.'],
    ['m2',1,'018478',95,'Скан с печатью в PDF.','active'],
    ['m1',2,'018490',160,'Согласовать время приезда водителя.'],
    ['lead',3,'018492',215,'Сверить количество мест с упаковочным листом.'],
    ['m4',1,'018493',310,'Подготовить копию для архива.','waiting'],
    ['m3',0,'018498',960,'Проверить серийный номер в паспорте.'],
    ['m2',2,'018501',1440,'Уточнить готовность заказа на складе.'],
    ['m4',0,'018401',-25,'Подготовить оригинал паспорта.','done'],
    ['m1',1,'018420',30,'Скан обеих страниц.','done']
  ]
  const base=Math.floor(now/900000)*900000
  rows.forEach(([author,c,number,m,note,status],i)=>{
    const at=base-(180-i*5)*60000
    s=apply(s,author,{type:'create',rev:s.rev,category:categories[c],number,note,due:base+m*60000},at)
    if(!status||status==='dispute')return
    const act=(type,delay,text)=>{
      const {id,rev}=s.tasks[i]
      s=apply(s,'helper',{type,id,rev,text},at+delay*60000)
    }
    act('take',15)
    if(status==='waiting')act('ask',25,i===1?'Подойдёт скан или нужен оригинал?':'За какой период нужна копия?')
    if(status==='done')act('finish',65)
  })
  const [a,b]=s.tasks.slice(2,4)
  return apply(s,'helper',{type:'dispute',id:a.id,rev:a.rev,other:b.id,otherRev:b.rev},base-600000)
}
