import {first,run,fail,requireThat,limit,random,hex,Problem} from './util.js'
import {parseFields} from './parse.js'
const maxBytes=4194304
const bytes=hex=>Uint8Array.from(hex.match(/../g),b=>parseInt(b,16))
const formats={'audio/webm':'webm','audio/ogg':'ogg','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/m4a':'m4a','audio/mpeg':'mp3','audio/mp3':'mp3','audio/wav':'wav','audio/x-wav':'wav','audio/flac':'flac'}
async function wrappingKey(env){
  if(!env.SPEECH_MASTER)fail(503,'Хранилище ключей не настроено.')
  return crypto.subtle.importKey('raw',bytes(env.SPEECH_MASTER),'AES-GCM',false,['encrypt','decrypt'])
}
export async function speechConfig(env){
  const managed=!!env.GROQ_API_KEY
  return {managed,speech:managed||!!await first(env.DB,'SELECT id FROM speech WHERE id=1')}
}
async function providerKey(env){
  if(env.GROQ_API_KEY)return env.GROQ_API_KEY
  const row=await first(env.DB,'SELECT iv,ciphertext FROM speech WHERE id=1')
  if(!row)return null
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(row.iv)},await wrappingKey(env),bytes(row.ciphertext)))
}
export async function setSpeech(env,key){
  requireThat(!env.GROQ_API_KEY,'Ключ указан в настройках размещения.',409)
  if(key===''){await run(env.DB,'DELETE FROM speech WHERE id=1');return}
  requireThat(typeof key==='string'&&/^gsk_[a-zA-Z0-9_-]{20,140}$/.test(key),'Проверьте ключ Groq.')
  let response
  try{
    response=await fetch('https://api.groq.com/openai/v1/models/whisper-large-v3-turbo',{headers:{authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(8000)})
  }catch{fail(503,'Не удалось связаться с Groq. Повторите позже.')}
  requireThat(response.ok,'Groq не подтвердил доступ к Whisper. Проверьте ключ и доступность модели.')
  const iv=random(12)
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv:bytes(iv)},await wrappingKey(env),new TextEncoder().encode(key))
  await run(env.DB,'INSERT OR REPLACE INTO speech(id,iv,ciphertext) VALUES(1,?,?)',iv,hex(encrypted))
}
export async function recognize(env,me,audio,mime){
  const key=await providerKey(env)
  if(!key)fail(503,'Облачное распознавание не настроено. Можно распознать на устройстве или ввести текст.')
  requireThat(audio.byteLength>0&&audio.byteLength<=maxBytes&&Object.hasOwn(formats,mime),'Нужен аудиофайл до 4 МБ.')
  await limit(env.DB,'audio:'+me.id,30,3600)
  const form=new FormData()
  form.append('file',new Blob([audio],{type:mime}),'voice.'+formats[mime])
  form.append('model','whisper-large-v3-turbo')
  form.append('language','ru')
  form.append('response_format','json')
  let result
  try{
    const response=await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',headers:{authorization:'Bearer '+key},body:form,redirect:'error',signal:AbortSignal.timeout(16000)})
    if(response.status===429)fail(429,'Лимит распознавания исчерпан. Попробуйте позже.')
    if(response.ok)result=await response.json()
  }catch(e){if(e instanceof Problem)throw e}
  if(!result?.text?.trim())fail(503,'Не удалось распознать речь. Попробуйте на устройстве или напишите текст.')
  requireThat(result.text.length<=800,'Сообщение слишком длинное. Запишите короче.')
  return result.text.trim()
}
export async function telegram(env,method,data){
  try{
    const r=await fetch('https://api.telegram.org/bot'+env.BOT_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(7000)})
    const body=await r.json()
    if(body.ok)return body.result
  }catch{}
  fail(503,'Telegram временно недоступен.')
}
export async function getAudio(env,id){
  const file=await telegram(env,'getFile',{file_id:id})
  const path=file.file_path
  requireThat(typeof path==='string'&&/^[a-zA-Z0-9_/-]+\.[a-z0-9]+$/i.test(path)&&file.file_size<=maxBytes,'Голосовое недоступно или слишком большое.')
  let audio
  try{
    const r=await fetch('https://api.telegram.org/file/bot'+env.BOT_TOKEN+'/'+path,{redirect:'error',signal:AbortSignal.timeout(7000)})
    if(r.ok&&Number(r.headers.get('content-length'))<=maxBytes)audio=await r.arrayBuffer()
  }catch{}
  requireThat(audio?.byteLength>0&&audio.byteLength<=maxBytes,'Не удалось загрузить запись.',503)
  return audio
}
export async function currentVoice(env,me,version){
  const row=await first(env.DB,'SELECT version,data FROM drafts WHERE member=? AND expires>?',me.id,Date.now())
  const voice=row&&JSON.parse(row.data).voice
  requireThat(me.tg&&voice&&(!version||row.version===version),'Эта запись уже обработана или устарела.',409)
  return {voice,version:row.version}
}
export async function voiceApi(env,me,path,b){
  requireThat(me.role!=='helper','Доступно только создателям поручений.',403)
  if(path==='pending')return {version:(await currentVoice(env,me)).version}
  if(path==='audio'){
    const {voice}=await currentVoice(env,me,b.version)
    return new Response(await getAudio(env,voice),{headers:{'Content-Type':'audio/ogg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
  }
  if(b.version)await currentVoice(env,me,b.version)
  if(path==='parse'){
    requireThat(typeof b.text==='string'&&b.text.trim()&&b.text.length<=800,'Введите до 800 символов.')
    const {category,number,due,note,action,company,date,clock}=parseFields(env,{},b.text)
    return {category,number,due,note,action,company,date,clock}
  }
  let audio,mime
  if(b.version){
    const {voice}=await currentVoice(env,me,b.version)
    audio=await getAudio(env,voice)
    mime='audio/ogg'
  }else{
    requireThat(typeof b.audio==='string'&&b.audio.length<=5600000&&typeof b.mime==='string','Не удалось прочитать файл.')
    mime=b.mime.split(';')[0].trim().toLowerCase()
    try{audio=Uint8Array.from(atob(b.audio),ch=>ch.charCodeAt(0))}catch{fail(400,'Некорректная запись.')}
  }
  return {text:await recognize(env,me,audio,mime)}
}
