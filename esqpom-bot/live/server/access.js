import {setSpeech,speechConfig} from './speech.js'
import {random,digest,sameSecret,verifier,fail,requireThat,statement,first,run,rows,changed,botName,zone,denied,noRights,validRole,passwordRules,fullName,limit} from './util.js'

export async function config(env){
  const branch=await first(env.DB,'SELECT registered FROM branch WHERE singleton=1')
  return {ready:!!branch,registration:!!branch?.registered,timezone:zone(env),bot:botName(env)}
}
export async function authorize(env,request){
  const token=request.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
  requireThat(token,denied,401)
  const session=await digest(token)
  const user=await first(env.DB,`SELECT u.id,u.name,u.role,u.tg,u.generation FROM staff u JOIN sessions s
    ON s.member=u.id AND s.generation=u.generation WHERE s.hash=? AND s.expires>? AND u.active=1`,session,Date.now())
  requireThat(user,denied,401)
  return {...user,session}
}
export const userView=u=>({id:u.id,name:u.name,role:u.role,linked:!!u.tg})
async function issue(env,user){
  const token=random()
  const res=await run(env.DB,`INSERT INTO sessions(hash,member,generation,expires)
    SELECT ?,id,generation,? FROM staff WHERE id=? AND generation=? AND active=1`,
    await digest(token),Date.now()+7*86400000,user.id,user.generation)
  requireThat(changed(res),denied,401)
  return {token}
}
async function add(env,b,role,mode){
  const {name,login}=fullName(b.name)
  passwordRules(b.password)
  const id=random(12),salt=random(16)
  const hash=await verifier(b.password,salt,env.PASSWORD_PEPPER)
  const allowed=mode==='register'?'registered=1':mode==='setup'?'NOT EXISTS(SELECT 1 FROM staff WHERE role=\'lead\')':'singleton=1'
  const sql=`INSERT OR IGNORE INTO staff(id,name,login,salt,verifier,role,created)
    SELECT ?,?,?,?,?,?,? FROM branch WHERE singleton=1 AND ${allowed}`
  const stmts=[statement(env.DB,sql,id,name,login,salt,hash,role,Date.now())]
  if(mode==='setup')stmts.unshift(statement(env.DB,'INSERT OR IGNORE INTO branch(singleton) VALUES(1)'))
  const results=await env.DB.batch(stmts)
  requireThat(changed(results.at(-1)),mode==='setup'?'Руководитель уже настроен.':'Это имя занято или регистрация закрыта.',409)
  return {id,generation:1}
}
export async function enter(env,mode,b,ip){
  const db=env.DB,now=Date.now()
  await limit(db,'auth:'+await digest(ip),40,300)
  await db.batch(['sessions','attempts','drafts','updates'].map(t=>statement(db,'DELETE FROM '+t+' WHERE expires<=?',now)))
  if(mode==='setup'){
    requireThat(typeof b.key==='string'&&sameSecret(await digest(b.key),env.OWNER_SETUP_HASH),'Ссылка настройки недействительна.',403)
    return issue(env,await add(env,b,'lead','setup'))
  }
  if(mode==='register'){
    requireThat((await config(env)).registration,'Самостоятельная регистрация закрыта.',403)
    await limit(db,'new:'+await digest(ip),10,3600)
    return issue(env,await add(env,b,'manager','register'))
  }
  const {login}=fullName(b.name)
  const k='login:'+await digest(login+'|'+ip)
  await limit(db,k,9,300)
  requireThat(typeof b.password==='string'&&b.password.length<=128)
  const u=await first(db,'SELECT id,generation,salt,verifier,active FROM staff WHERE login=?',login)
  const hash=await verifier(b.password,u?.salt||random(16),env.PASSWORD_PEPPER)
  requireThat(u?.active&&sameSecret(hash,u.verifier),'Проверьте ФИО и пароль или обратитесь к руководителю.',401)
  await run(db,'DELETE FROM attempts WHERE key=?',k)
  return issue(env,u)
}
export async function unlink(env,id){
  await env.DB.batch([
    statement(env.DB,'UPDATE staff SET tg=NULL,link_hash=NULL,link_until=NULL WHERE id=?',id),
    statement(env.DB,'DELETE FROM drafts WHERE member=?',id)
  ])
  return {ok:true}
}
export async function link(env,me){
  requireThat(!me.tg,'Telegram уже привязан.',409)
  const key=random(24),expires=Date.now()+600000
  const result=await run(env.DB,`UPDATE staff SET link_hash=?,link_until=? WHERE id=? AND active=1 AND generation=? AND tg IS NULL`,
     await digest(key),expires,me.id,me.generation)
  requireThat(changed(result),denied,401)
  return {url:'https://t.me/'+botName(env)+'?start='+key,expires}
}
export async function attach(env,telegramId,key){
  if(!/^[a-f0-9]{48}$/.test(key))return false
  const res=await run(env.DB,`UPDATE OR IGNORE staff SET tg=?,link_hash=NULL,link_until=NULL
    WHERE active=1 AND tg IS NULL AND link_hash=? AND link_until>?`,telegramId,await digest(key),Date.now())
  return changed(res)
}
async function changeUser(env,b){
  const db=env.DB
  requireThat(typeof b.id==='string'&&b.id.length<=64)
  const target=await first(db,'SELECT role FROM staff WHERE id=?',b.id)
  requireThat(target&&validRole(target.role),'Руководителя изменить нельзя.',403)
  if(b.type==='unlink')return unlink(env,b.id)
  let set,values
  if(b.type==='role'){
    requireThat(validRole(b.role));set='role=?';values=[b.role]
  }else if(b.type==='active'){
    requireThat(typeof b.active==='boolean');set='active=?';values=[Number(b.active)]
  }else if(b.type==='password'){
    passwordRules(b.password)
    const salt=random(16)
    set='salt=?,verifier=?';values=[salt,await verifier(b.password,salt,env.PASSWORD_PEPPER)]
  }else fail(400,'Неизвестная команда.')
  const reset=b.type==='role'?'':'tg=NULL,'
  await db.batch([
    statement(db,`UPDATE staff SET ${set},${reset} link_hash=NULL,link_until=NULL,generation=generation+1 WHERE id=? AND role!='lead'`,...values,b.id),
    statement(db,'DELETE FROM sessions WHERE member=?',b.id),
    statement(db,'DELETE FROM drafts WHERE member=?',b.id)
  ])
}
export async function admin(env,me,b){
  requireThat(me.role==='lead',noRights,403)
  if(b){
    if(b.type==='speech'){await setSpeech(env,b.key)}else if(b.type==='create'){
      requireThat(validRole(b.role))
      await add(env,b,b.role,'admin')
    }else if(b.type==='registration'){
      requireThat(typeof b.registration==='boolean')
      await run(env.DB,'UPDATE branch SET registered=? WHERE singleton=1',Number(b.registration))
    }else await changeUser(env,b)
  }
  const users=await rows(env.DB,'SELECT id,name,role,active,tg FROM staff ORDER BY created')
  return {...await speechConfig(env),registration:(await config(env)).registration,users:users.map(u=>({...userView(u),active:!!u.active}))}
}
