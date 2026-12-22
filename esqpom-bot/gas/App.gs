function formatDue_(ms,tz) {
  return Utilities.formatDate(new Date(ms),tz,'dd.MM.yyyy HH:mm')
}

function localOffset_(ms,tz) {
  const [day,month,year,hour,minute]=formatDue_(ms,tz).split(/[. :]/).map(Number)
  return Date.UTC(year,month-1,day,hour,minute)-ms
}

function parseDue_(text,now,tz) {
  if (typeof text!=='string' || /[\x00-\x1f\x7f-\x9f]/.test(text)) return null
  const match=/^([\p{L}\p{N}\/-]{1,32}) +(?:(\d{2}\.\d{2}\.\d{4}) +)?([01]\d:[0-5]\d|2[0-3]:[0-5]\d)(?: +(.+))?$/u.exec(text.trim())
  if (!match) return null
  try {
    const date=match[2] || Utilities.formatDate(new Date(now),tz,'dd.MM.yyyy')
    const local=date+' '+match[3]
    const due=Utilities.parseDate(local,tz,'dd.MM.yyyy HH:mm').getTime()
    if (formatDue_(due,tz)!==local) return null
    // A second offset around a clock change may map a different instant to the same local minute.
    const offset=localOffset_(due,tz)
    for (const hours of [-36,36]) {
      const other=due+offset-localOffset_(due+hours*3600000,tz)
      if (other!==due && formatDue_(other,tz)===local) return null
    }
    const details={doc:match[1],due,note:match[4]||''}
    return validDetails_(details,now)?details:null
  } catch (_) { return null }
}

function processUpdate_(u,cfg) {
  const actor=String(u.userId)
  if (cfg?.mode!=='pilot' || !cfg.sheetId || !cfg.tz || !/^\d+$/.test(actor) ||
      !['lead','manager','helper'].includes(cfg.users[actor]?.role)) return
  const ctx={now:Date.now(),tz:cfg.tz,users:cfg.users,
    kinds:{pass:'Паспорт',upd:'Копия УПД',ship:'Уточнить отгрузку'},
    parseDue:parseDue_,formatDue:formatDue_}
  const result=transact_(u.updateId,ctx.now,snapshot=>{
    const delta=decide_(snapshot,{...u,userId:actor,updateId:String(u.updateId)},ctx)
    if (u.op==='audio') delta.views=[{to:actor,screen:'notice',data:{
      text:'Аудио не поддерживается. Введите текст вручную. Для новой задачи используйте /new.'}}]
    const messages=[]
    for (const view of delta.views) {
      const role=cfg.users[view.to].role
      messages.push({...render_(view,ctx),_role:role})
      if (view.screen==='control' && role==='lead' && snapshot.failed)
        messages.push({chat_id:view.to,text:'Не доставлено уведомлений: '+snapshot.failed,_role:role})
    }
    return {...delta,messages}
  })
  if (u.callbackId) telegram_('answerCallbackQuery',{callback_query_id:u.callbackId})
  if (result.state==='applied' && result.ids.length) deliver_(5)
  return result
}

function deliver_(limit) {
  const batch=claim_(Date.now(),limit)
  for (const item of batch) {
    const cfg=config_()
    const {_role,...payload}=item.payload
    const allowed=cfg?.mode==='pilot' && String(payload.chat_id)===item.to &&
      ['lead','helper','manager'].includes(_role) && cfg.users[item.to]?.role===_role
    const result=allowed ? telegram_('sendMessage',payload) : {ok:false,code:403,retryAfter:0}
    settle_(item.id,item.leaseId,result,Date.now())
  }
}

function recoverQueue() {
  if (config_()?.mode!=='pilot') return
  const now=Date.now()
  store_(['Drafts'],false,(rows,put)=>{
    for (const d of rows.Drafts)
      if (Number.isSafeInteger(d.expires) && d.expires<=now) put('Drafts',{},d)
  })
  deliver_(10)
}
