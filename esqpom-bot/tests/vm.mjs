import vm from 'node:vm'
import {readFileSync,readdirSync} from 'node:fs'

export function harness(options={}) {
  const props={MODE:'test',HOOK_PATH:'x'.repeat(43),BOT_TOKEN:'fixture',
    USERS_JSON:JSON.stringify({101:{role:'lead',name:'Р'},102:{role:'helper',name:'П'},103:{role:'manager',name:'М'}}),
    WEBAPP_URL:'https://script.google.com/macros/s/example/exec',TZ:'Europe/Moscow',
    AI_ENABLED:'false',VOICE_ENABLED:'false',...options.props}
  const calls=[]
  let locked=false, serial=0, now=options.now??Date.UTC(2026,0,15,9)
  const lock={
    waitLock(){if(locked) throw Error('busy');locked=true},
    tryLock(){if(locked)return false;locked=true;return true},
    hasLock(){return locked},
    releaseLock(){locked=false}
  }
  const properties={
    getProperties:()=>({...props}),getProperty:key=>props[key]??null,
    setProperty(key,value){
      if(key==='PING_IDS'&&!locked)throw Error('missing lock')
      props[key]=String(value)
      return this
    },
    deleteProperty(key){delete props[key];return this}
  }
  const api=vm.createContext({
    Date:class extends Date {
      constructor(...args){super(...(args.length?args:[now]))}
      static now(){return now}
    },
    Utilities:{getUuid:()=>String(++serial).padStart(32,'0')},
    PropertiesService:{getScriptProperties:()=>properties},
    LockService:{getScriptLock:()=>lock},
    HtmlService:{createHtmlOutput:html=>({html})},
    UrlFetchApp:{fetch(url,params){
      const call={method:url.split('/').pop(),payload:JSON.parse(params.payload)}
      calls.push(call)
      const res=options.fetch?.(call)??{status:200,body:{ok:true,result:true}}
      return {getResponseCode:()=>res.status,getContentText:()=>JSON.stringify(res.body)}
    }},
    ...options.services
  })
  const dir=new URL('../gas/',import.meta.url)
  for(const file of readdirSync(dir).filter(f=>f.endsWith('.gs')))
    vm.runInContext(readFileSync(new URL(file,dir),'utf8'),api,{filename:file})
  const event=(u,pathInfo=props.HOOK_PATH)=>({pathInfo,postData:{contents:typeof u==='string'?u:JSON.stringify(u)}})
  return {api,calls,props,event,post:(...args)=>api.doPost(event(...args)),advance:ms=>now+=ms}
}
