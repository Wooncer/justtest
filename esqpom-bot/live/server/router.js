import {speechResource} from './resources.js'
import {Problem,fail,requireThat,sameSecret,run,noRights} from './util.js'
import {authorize,admin,config,enter,link,unlink} from './access.js'
import {mutate,viewQueue} from './queue.js'
import {voiceApi,currentVoice} from './speech.js'
import {webhook} from './bot.js'
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Permissions-Policy':'microphone=(self), camera=(), geolocation=()'}
const entries=['setup','register','login']
function json(value,status=200){return Response.json(value,{status,headers})}
async function body(req,cap=16384){
  requireThat(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json','Ожидается JSON.',415)
  requireThat(Number(req.headers.get('content-length'))<=cap&&req.body,'Запрос слишком большой.',413)
  let size=0,text=''
  const reader=req.body.getReader(),dec=new TextDecoder()
  while(true){
    const {value,done}=await reader.read()
    if(done)break
    size+=value.byteLength
    if(size>cap){await reader.cancel();fail(413,'Запрос слишком большой.')}
    text+=dec.decode(value,{stream:true})
  }
  let b
  try{b=JSON.parse(text+dec.decode())}catch{fail(400,'Некорректный запрос.')}
  requireThat(b&&typeof b==='object'&&!Array.isArray(b))
  return b
}
async function api(req,env,url){
  const path=url.pathname.slice(5)
  const get=req.method==='GET'
  requireThat(get||req.method==='POST','Метод недоступен.',405)
  if(path==='telegram'&&!get){
    requireThat(env.BOT_TOKEN&&sameSecret(req.headers.get('x-telegram-bot-api-secret-token'),env.TELEGRAM_SECRET),noRights,403)
    return webhook(env,await body(req,200000))
  }
  const origin=req.headers.get('origin')
  requireThat(!origin||origin===url.origin||origin===env.PUBLIC_ORIGIN,noRights,403)
  requireThat(!req.headers.get('sec-fetch-site')||['same-origin','none'].includes(req.headers.get('sec-fetch-site')),noRights,403)
  if(path==='config'&&get)return config(env)
  if(entries.includes(path)&&!get)return enter(env,path,await body(req),req.headers.get('cf-connecting-ip')||'none')
  const me=await authorize(env,req)
  if(path==='state'&&get)return viewQueue(env,me)
  if(path==='admin')return admin(env,me,get?null:await body(req))
  if(path.startsWith('voice/')){
    const name=path.slice(6)
    requireThat((get?['pending','audio']:['parse','transcribe']).includes(name),'Команда недоступна.',404)
    return voiceApi(env,me,name,get?{version:req.headers.get('x-voice-version')}:await body(req,name==='transcribe'?5650000:12000))
  }
  if(!get){
    const b=await body(req,16384)
    if(path==='logout'){
      await run(env.DB,'DELETE FROM sessions WHERE hash=?',me.session)
      return {ok:true}
    }
    if(path==='link')return link(env,me)
    if(path==='unlink')return unlink(env,me.id)
    if(path==='action'){
      const opts={}
      if(b.voiceVersion){
        requireThat(b.type==='create'&&typeof b.voiceVersion==='string')
        await currentVoice(env,me,b.voiceVersion)
        opts.version=b.voiceVersion;opts.origin='telegram:'+b.voiceVersion
      }
      await mutate(env,me,b,opts)
      return viewQueue(env,me)
    }
  }
  fail(404,'Команда не найдена.')
}
export async function handle(req,env,assets){
  try{
    const url=new URL(req.url)
    if(url.pathname.startsWith('/api/')){
      const result=await api(req,env,url)
      return result instanceof Response?result:json(result)
    }
    const pathname=url.pathname==='/'?'/index.html':url.pathname
    if(req.method==='GET'&&pathname.startsWith('/speech-assets/'))return speechResource(pathname)
    if(pathname==='/favicon.ico')return new Response(null,{status:204})
    if(!['GET','HEAD'].includes(req.method)||!Object.hasOwn(assets,pathname))return new Response('Страница не найдена',{status:404,headers})
    const type=pathname.endsWith('.html')?'text/html':pathname.endsWith('.css')?'text/css':'text/javascript'
    const csp=pathname==='/speech-worker.js'?
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net https://huggingface.co https://*.huggingface.co https://*.hf.co; worker-src 'none'":
      "default-src 'none'; script-src 'self' https://telegram.org/js/telegram-web-app.js; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org"
    return new Response(req.method==='HEAD'?null:assets[pathname],{headers:{...headers,'Content-Type':type+'; charset=utf-8','Content-Security-Policy':csp}})
  }catch(e){
    if(e instanceof Problem)return json({error:e.message},e.status)
    return json({error:'Сервис временно недоступен. Повторите позже.'},503)
  }
}
