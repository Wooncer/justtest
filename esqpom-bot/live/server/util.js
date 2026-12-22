const enc = new TextEncoder()
export const hex = a => Array.from(new Uint8Array(a),v=>v.toString(16).padStart(2,'0')).join('')
export const random = (bytes=32) => hex(crypto.getRandomValues(new Uint8Array(bytes)))
export const digest = async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)))
export function sameSecret(a,b){
  if(typeof a!=='string'||typeof b!=='string'||!a||a.length!==b.length)return false
  let d=0
  for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i)
  return d===0
}
export async function verifier(password,salt,pepper){
  if(!pepper)fail(503,'Вход ещё не настроен.')
  const secret=await crypto.subtle.importKey('raw',enc.encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  const input=await crypto.subtle.sign('HMAC',secret,enc.encode(password))
  const key=await crypto.subtle.importKey('raw',input,'PBKDF2',false,['deriveBits'])
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:100000},key,256))
}
export class Problem extends Error {
  constructor(status,message){super(message);this.status=status}
}
export function fail(status,message){throw new Problem(status,message)}
export function requireThat(ok,message='Проверьте заполнение полей.',status=400){if(!ok)fail(status,message)}
export const statement=(db,sql,...params)=>params.length?db.prepare(sql).bind(...params):db.prepare(sql)
export const first=(db,...args)=>statement(db,...args).first()
export const run=(db,...args)=>statement(db,...args).run()
export const rows=async(db,...args)=>(await statement(db,...args).all()).results
export const changed=result=>result.meta.changes>0
export const botName=env=>env.BOT_NAME||'Esqpom_bot'
export const offset=env=>Number(env.BRANCH_UTC??3)
export const zone=env=>'UTC'+(offset(env)>=0?'+':'')+offset(env)
export const denied='Войдите в систему ещё раз.'
export const noRights='Недостаточно прав.'
export const stale='Очередь изменилась. Обновите её и повторите действие.'
export const validRole=role=>role==='manager'||role==='helper'
export function passwordRules(p){
  requireThat(typeof p==='string'&&p.length>=8&&p.length<=128&&p.trim().length>0,'Нужен пароль от 8 до 128 символов.')
}
export function fullName(s){
  requireThat(typeof s==='string'&&s.length<=150)
  const name=s.normalize('NFKC').trim().replace(/\s+/gu,' ')
  requireThat(name.length>=2&&name.length<=90&&/^[\p{L}\p{M} .’'\-]+$/u.test(name)&&/\p{L}/u.test(name),'Укажите ФИО без цифр и спецсимволов.')
  return {name,login:name.toLocaleLowerCase('ru').replace(/ё/g,'е')}
}
export async function limit(db,key,cap,seconds){
  const now=Date.now(),until=now+seconds*1000
  const r=await first(db,`INSERT INTO attempts(key,n,expires) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET n=CASE WHEN expires<=? THEN 1 ELSE n+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING n`,key,until,now,now)
  requireThat(r.n<=cap,'Слишком много попыток. Попробуйте позже.',429)
}
