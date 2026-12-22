function config_() {
  const p = PropertiesService.getScriptProperties().getProperties()
  if (!['test','pilot'].includes(p.MODE) || !p.BOT_TOKEN ||
      !/^[A-Za-z0-9_-]{43,}$/.test(p.HOOK_PATH || '') || p.HOOK_PATH === p.BOT_TOKEN) return null
  let users
  try { users = JSON.parse(p.USERS_JSON) } catch (_) { return null }
  if (!users || typeof users !== 'object' || Array.isArray(users)) return null
  if (p.MODE==='pilot') {
    if (!p.SHEET_ID?.trim() || !p.TZ?.trim() || p.AI_ENABLED!=='false' || p.VOICE_ENABLED!=='false') return null
    try { new Intl.DateTimeFormat('en',{timeZone:p.TZ}) } catch (_) { return null }
    const counts={lead:0,helper:0,manager:0}
    for (const [id,user] of Object.entries(users)) {
      if (!/^[1-9]\d*$/.test(id) || !['lead','helper','manager'].includes(user?.role) ||
          typeof user.name!=='string' || !user.name.trim()) return null
      counts[user.role]++
    }
    if (counts.lead!==1 || counts.helper!==1 || counts.manager>4) return null
  }
  return {mode:p.MODE, hookPath:p.HOOK_PATH, users, tz:p.TZ, sheetId:p.SHEET_ID}
}

function normalize_(e,cfg) {
  if (!cfg || !cfg.hookPath || e?.pathInfo !== cfg.hookPath ||
      typeof e.postData?.contents !== 'string') return null
  let body
  try { body = JSON.parse(e.postData.contents) } catch (_) { return null }
  if (!Number.isSafeInteger(body?.update_id) || body.update_id < 0 ||
      Object.keys(body).length !== 2) return null
  const cb = body.callback_query
  const msg = cb ? cb.message : body.message
  const from = cb ? cb.from : msg?.from
  const userId = from?.id
  if (!Number.isSafeInteger(userId) || userId <= 0 || from.is_bot ||
      msg?.chat?.type !== 'private' || msg.chat.id !== userId ||
      !['lead','helper','manager'].includes(cfg.users[userId]?.role)) return null
  let op='text', ref='', rev=0, text='', callbackId=''
  if (cb) {
    if (typeof cb.id !== 'string' || !cb.id || typeof cb.data !== 'string' || cb.data.length>64) return null
    const parts = /^([a-z][a-z0-9_]*)\|([^|\s]*)\|(\d+)$/.exec(cb.data)
    if (!parts || !Number.isSafeInteger(Number(parts[3]))) return null
    op=parts[1]
    ref=parts[2]
    rev=Number(parts[3])
    callbackId=cb.id
  } else {
    if (cfg.mode==='pilot' && (msg.voice?.file_id || msg.audio?.file_id))
      return {updateId:body.update_id,userId,op:'audio',ref,rev,text,callbackId}
    if (typeof msg.text !== 'string' || !msg.text.trim()) return null
    text=msg.text.trim()
    if (text.startsWith('/')) {
      const match=/^\/([a-z][a-z0-9_]*)(?:\s+([\s\S]+))?$/.exec(text)
      if (!match || match[1]==='text') return null
      op=match[1]
      text=match[2] || ''
    }
  }
  return {updateId:body.update_id,userId,op,ref,rev,text,callbackId}
}

function doPost(e) {
  const cfg=config_()
  const u=normalize_(e,cfg)
  if (u && cfg.mode==='test' && u.op==='ping' && !u.ref && !u.rev && !u.text) ping_(u)
  if (u && cfg.mode==='pilot' && cfg.sheetId && cfg.tz && typeof processUpdate_==='function')
    processUpdate_(u,cfg)
  return HtmlService.createHtmlOutput('ok')
}

function ping_(u) {
  const lock=LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const props=PropertiesService.getScriptProperties()
    const ids=JSON.parse(props.getProperty('PING_IDS') || '[]')
    if (ids.includes(u.updateId)) return
    ids.push(u.updateId)
    props.setProperty('PING_IDS',JSON.stringify(ids.slice(-100)))
  } finally { lock.releaseLock() }
  if (u.callbackId) telegram_('answerCallbackQuery',{callback_query_id:u.callbackId,text:'pong'})
  else telegram_('sendMessage',{chat_id:u.userId,text:'pong',
    reply_markup:{inline_keyboard:[[{text:'ping',callback_data:'ping||0'}]]}})
}

function telegram_(method,payload) {
  return botRequest_(method,payload,false)
}

function botRequest_(method,payload,diagnostic) {
  const failure={ok:false,code:0,retryAfter:0}
  try {
    const token=PropertiesService.getScriptProperties().getProperty('BOT_TOKEN')
    if (!token || !/^[a-zA-Z0-9_:-]+$/.test(token) || !/^[A-Za-z]+$/.test(method)) return failure
    const res=UrlFetchApp.fetch('https://api.telegram.org/bot'+token+'/'+method,{
      method:'post',contentType:'application/json',payload:JSON.stringify(payload),
      muteHttpExceptions:true,followRedirects:false
    })
    const code=res.getResponseCode()
    failure.code=code
    const data=JSON.parse(res.getContentText())
    const delay=data.parameters?.retry_after
    const result={ok:code===200 && data.ok===true,code,
      retryAfter:Number.isSafeInteger(delay) && delay>0 ? delay : 0}
    if (diagnostic && result.ok) {
      const info=data.result
      result.pending_update_count=Number.isSafeInteger(info.pending_update_count)?info.pending_update_count:null
      result.last_error_date=Number.isSafeInteger(info.last_error_date)?info.last_error_date:null
      result.active=!!info.url
    }
    return result
  } catch (_) { return failure }
}
