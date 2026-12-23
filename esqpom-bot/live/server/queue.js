import {zone} from './time.js'
import {apply,visible} from './model.js'
import {first,statement,requireThat,changed,fail,stale,random,denied} from './util.js'
import {userView} from './access.js'

async function snapshot(db,me){
  const restricted=me.role==='manager'
  const r=await db.batch([
    statement(db,'SELECT rev,EXISTS(SELECT 1 FROM speech WHERE id=1) AS speech FROM branch WHERE singleton=1'),
    statement(db,'SELECT id,name,role FROM staff'),
    restricted?statement(db,'SELECT payload FROM tasks WHERE author=?',me.id):statement(db,'SELECT payload FROM tasks'),
    statement(db,'SELECT id,tg FROM staff WHERE id=? AND active=1 AND generation=? AND role=?',me.id,me.generation,me.role),
    statement(db,'SELECT data,version,expires FROM drafts WHERE member=? AND expires>?',me.id,Date.now())
  ])
  const actor=r[3].results[0]
  requireThat(actor&&(!me.viaBot||actor.tg===me.tg),denied,401)
  return {speech:!!r[0].results[0].speech,state:{rev:r[0].results[0].rev,users:r[1].results,tasks:r[2].results.map(t=>JSON.parse(t.payload))},
    actor, draft:r[4].results[0]}
}
export async function viewQueue(env,me){
  const {state,draft,actor,speech}=await snapshot(env.DB,me)
  return {...visible(state,me.id),me:userView({...me,tg:actor.tg}),speech:speech||!!env.GROQ_API_KEY,voice:!!(draft&&JSON.parse(draft.data).voice),timezone:zone(env)}
}
export async function mutate(env,me,action,options={}){
  const db=env.DB
  const {origin=null,version=null}=options
  if(origin&&await first(db,'SELECT id FROM tasks WHERE origin=?',origin))return
  const {state,draft}=await snapshot(db,me)
  if(version)requireThat(version===draft?.version,stale,409)
  const isCreate=action?.type==='create'
  // Cancellation of a priority request can affect another manager's task.
  if(me.role==='manager'&&action?.type==='cancel'){
    const other=state.tasks.find(t=>t.id===action.id)?.peer
    if(other){
      const p=await first(db,'SELECT payload FROM tasks WHERE id=?',other)
      if(!p)fail(409,stale)
      if(!state.tasks.some(t=>t.id===other))state.tasks.push(JSON.parse(p.payload))
    }
  }
  let next
  try{
    next=apply(state,me.id,origin?{...action,rev:state.rev}:action,Date.now())
  }catch(e){
    if(e.message.startsWith('Данные изменились'))fail(409,stale)
    if(e.message==='Действие недоступно')fail(403,'Действие недоступно.')
    if(e.message.length<100&&/^[А-ЯЁ]/.test(e.message))fail(400,e.message)
    fail(400,'Проверьте поручение.')
  }
  const key=random(16)
  const guard=version?' AND EXISTS (SELECT 1 FROM drafts WHERE member=? AND version=? AND expires>?)':''
  const params=version?[me.id,version,Date.now()]:[]
  if(me.viaBot)params.push(me.tg)
  const operations=[statement(db,`UPDATE branch SET rev=rev+1, marker=? WHERE singleton=1 AND rev=?
    AND EXISTS (SELECT 1 FROM staff WHERE id=? AND active=1 AND generation=? AND role=?)${guard}
    ${me.viaBot?'AND EXISTS (SELECT 1 FROM staff WHERE tg=? AND id=?)':''}`,
    key,state.rev,me.id,me.generation,me.role,...params,...(me.viaBot?[me.id]:[]))]
  for(const [i,t] of next.tasks.entries()){
    if(state.tasks[i]?.rev===t.rev)continue
    const payload=JSON.stringify(t)
    requireThat(new TextEncoder().encode(payload).length<900000,'История поручения слишком большая.')
    operations.push(isCreate?
      statement(db,'INSERT INTO tasks(id,author,payload,origin) SELECT ?,?,?,? FROM branch WHERE marker=?',t.id,t.author,payload,origin,key):
      statement(db,'UPDATE tasks SET payload=? WHERE id=? AND EXISTS(SELECT 1 FROM branch WHERE marker=?)',payload,t.id,key))
  }
  if(version)operations.push(statement(db,`DELETE FROM drafts WHERE member=? AND version=? AND EXISTS (SELECT 1 FROM branch WHERE marker=?)`,me.id,version,key))
  const result=await db.batch(operations)
  if(!changed(result[0])){
    if(origin&&await first(db,'SELECT id FROM tasks WHERE origin=?',origin))return
    fail(409,stale)
  }
}
