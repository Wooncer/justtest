import {zone} from './time.js'
import {first,run,changed,requireThat,random,Problem,limit} from './util.js'
import {parseFields,nextStep,localDue,describe} from './parse.js'
import {telegram,getAudio,recognize,speechConfig} from './speech.js'
import {attach} from './access.js'
import {mutate} from './queue.js'
import {categories} from './model.js'

const cancel='Отменить'
const hint='Пришлите поручение текстом или голосом. Например, «Паспорт по заказу 00123 завтра к 15:30». Для отмены — /cancel.'
const yes='Добавить в очередь'
const remove={remove_keyboard:true}
function keyboard(...rows){
  return {keyboard:rows.map(r=>r.map(text=>({text}))),resize_keyboard:true,one_time_keyboard:true}
}
function prompt(env,d){
  if(d.voice)return ['Запись получена. Нажмите «Поручения», войдите в свой профиль и выберите «Разобрать голосовое». Запись доступна 30 минут. Можно также прислать текст сюда.',keyboard([cancel])]
  const keys=keyboard([cancel])
  switch(d.step){
    case 'category':return ['Что нужно сделать? Выберите вид поручения.',keyboard(categories.slice(0,2),categories.slice(2),[cancel])]
    case 'number':return ['Укажите номер документа или заказа. Если номера нет, нажмите «Без номера».',keyboard(['Без номера'],[cancel])]
    case 'due':return ['К какому сроку? Укажите будущее время, например «завтра к 15:30» или «через час». Часовой пояс '+zone(env)+'.',keys]
    case 'note':return ['Что именно нужно сделать? Напишите поручение одним сообщением.',keys]
    default:return ['Проверьте поручение\n\n'+describe(env,d)+'\n\nДобавить в очередь?',keyboard([yes],['Исправить',cancel])]
  }
}
async function answer(env,me,message){
  const db=env.DB
  const txt=message.text?.trim()||''
  const cmd=txt.toLowerCase()
  if(cmd==='/cancel'||cmd==='отменить'||cmd==='отмена'||cmd==='нет'||cmd==='исправить'||cmd==='/new'){
    await run(db,'DELETE FROM drafts WHERE member=?',me.id)
    return [cmd==='исправить'||cmd==='/new'?hint:'Черновик отменён.',remove]
  }
  if(me.role==='helper')return ['Для работы с очередью нажмите «Поручения» в меню. Создавать поручения могут менеджеры и руководитель.',remove]
  await limit(db,'bot:'+me.id,80,600)
  const row=await first(db,'SELECT version,data FROM drafts WHERE member=? AND expires>?',me.id,Date.now())
  const prior=row?JSON.parse(row.data):{}
  if(cmd==='/start'||cmd==='/help')return row?prompt(env,prior):[hint,remove]
  if([yes.toLowerCase(),'да','добавить','подтвердить'].includes(cmd)){
    if(!row||prior.step!=='confirm')return row?prompt(env,prior):['Нет готового черновика. '+hint,remove]
    if(prior.due>Date.now()){
      const {category,number,note,due,action,company}=prior
      await mutate(env,me,{type:'create',category,number,note,due,action,company},{origin:'telegram:'+row.version,version:row.version})
      return ['В очереди — '+category+' № '+number+'\nСрок — '+localDue(env,due)+'.',remove]
    }
    prior.step='due'
    delete prior.due
    delete prior.clock
  }
  let input=txt,d
  if(message.voice){
    const v=message.voice
    if(!v.file_id||v.duration>60||v.file_size>4194304)return ['Запишите сообщение до одной минуты и до 4 МБ.',remove]
    if((await speechConfig(env)).speech){
      try{input=await recognize(env,me,await getAudio(env,v.file_id),'audio/ogg')}catch{input=''}
    }
    if(!input)d={voice:v.file_id,step:'voice'}
  }else if(!txt)return ['Поддерживаются текстовые и голосовые сообщения.',remove]
  if(input.length>800)return ['Сократите сообщение до 800 символов.',remove]
  if(!d){
    if(prior.step==='confirm'){
      return ['Подтвердите текущий черновик или выберите «Исправить», чтобы ввести поручение заново.\n\n'+describe(env,prior),keyboard([yes],['Исправить',cancel])]
    }
    const base=prior.voice?{}:prior
    d=parseFields(env,base,input)
    d.step=nextStep(d)
  }
  const version=random(16),expiry=Date.now()+1800000
  const save=await run(db,`INSERT INTO drafts(member,data,version,expires)
    SELECT id,?,?,? FROM staff WHERE id=? AND tg=? AND active=1 AND generation=?
    ON CONFLICT(member) DO UPDATE SET data=excluded.data,version=excluded.version,expires=excluded.expires
    WHERE drafts.version=? OR drafts.expires<=?`,
    JSON.stringify(d),version,expiry,me.id,me.tg,me.generation,row?.version??'',Date.now())
  requireThat(changed(save),'Черновик изменился. Пришлите /start, чтобы проверить его.',409)
  return prompt(env,d)
}
async function route(env,m,tg){
  const text=m.text?.trim()||''
  const link=text.match(/^\/start(?:@\w+)?\s+([A-Za-z0-9_-]+)$/)
  if(link){
    const linked=await attach(env,tg,link[1])
    return [linked?'Telegram привязан. '+hint:'Ссылка недействительна или аккаунт уже привязан. Проверьте раздел «Профиль» и получите новую ссылку.',remove]
  }
  const me=await first(env.DB,'SELECT id,name,role,generation,tg FROM staff WHERE tg=? AND active=1',tg)
  if(!me)return ['Откройте «Поручения» в меню, войдите в профиль и нажмите «Привязать Telegram». Пароль в чат отправлять не нужно.',remove]
  return answer(env,{...me,viaBot:true},m)
}
export async function webhook(env,update){
  const m=update.message,uid=update.update_id
  if(!Number.isSafeInteger(uid)||!m||m.chat?.type!=='private'||!Number.isSafeInteger(m.from?.id)||m.from.is_bot||m.chat.id!==m.from.id)return {ok:true}
  const now=Date.now()
  const accepted=await run(env.DB,`INSERT INTO updates(id,expires,finished) VALUES(?,?,0)
    ON CONFLICT(id) DO UPDATE SET expires=excluded.expires WHERE updates.finished=0 AND updates.expires<=?`,uid,now+60000,now)
  if(!changed(accepted))return {ok:true}
  const tg=String(m.from.id)
  let response
  try{
    try{response=await route(env,m,tg)}
    catch(e){if(e instanceof Problem&&e.status<500)response=[e.message,remove];else throw e}
    await run(env.DB,'UPDATE updates SET finished=1,expires=? WHERE id=?',Date.now()+2*86400000,uid)
    const [text,reply_markup]=response
    try{
      await telegram(env,'sendMessage',{chat_id:tg,text,reply_markup})
    }catch{
      // Telegram can execute a Bot API method from the webhook response.
      return {method:'sendMessage',chat_id:tg,text,reply_markup}
    }
    return {ok:true}
  }catch(e){
    await run(env.DB,'DELETE FROM updates WHERE id=? AND finished=0',uid)
    throw e
  }
}
