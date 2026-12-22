import {createServer} from 'node:http'
import {readFileSync,readdirSync} from 'node:fs'
import {database} from './local-db.mjs'
import {random,digest} from '../server/util.js'
import {handle} from '../server/router.js'
import {enter} from '../server/access.js'
const key=random(),env={DB:database(),OWNER_SETUP_HASH:await digest(key),PASSWORD_PEPPER:random(),SPEECH_MASTER:random(),BRANCH_UTC:3}
await enter(env,'setup',{key,name:'Тестовый руководитель',password:random()},'preview')
const assets=Object.fromEntries(readdirSync('web').map(name=>['/'+name,readFileSync('web/'+name,'utf8')]))
createServer(async(req,res)=>{
  try{
    const body=['GET','HEAD'].includes(req.method)?undefined:req
    const origin='http://'+req.headers.host
    const r=await handle(new Request(origin+req.url,{method:req.method,headers:req.headers,body,duplex:'half'}),env,assets)
    res.writeHead(r.status,Object.fromEntries(r.headers))
    res.end(Buffer.from(await r.arrayBuffer()))
  }catch{res.writeHead(500);res.end()}
}).listen(Number(process.env.PORT||3000),'0.0.0.0')
