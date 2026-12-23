import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const web=join(root,'web')
const apiOrigin='https://esqpom-queue.katerisha.chatgpt.site'
const policy=[
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "script-src 'self' https://telegram.org/js/telegram-web-app.js",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "media-src 'self' blob:",
  "worker-src 'self'",
  'connect-src '+apiOrigin
].join('; ')
const read=path=>readFile(join(root,path),'utf8')
export async function buildPages(destination){
  const output=resolve(destination||join(root,'dist/pages/app'))
  if(output===web)throw Error('Choose an output directory other than web.')
  const assets=new Map()
  for(const file of (await readdir(web)).sort()){
    if(!/^[a-z-]+\.(?:html|js|css)$/.test(file))throw Error('Unexpected public asset '+file)
    assets.set(file,await read('web/'+file))
  }
  const html=assets.get('index.html')
  const charset='<meta charset="utf-8">'
  if(!html.includes(charset)||!html.includes('./app.js')||!html.includes('<main hidden>'))throw Error('Unexpected HTML layout')
  const withPolicy=rules=>html.replace(charset,charset+'\n<meta http-equiv="Content-Security-Policy" content="'+rules+'">')
  assets.set('index.html',withPolicy(policy))
  assets.set('deployment.js','export const apiOrigin='+JSON.stringify(apiOrigin)+'\n')
  assets.set('style.css',assets.get('style.css')+'\n'+await read('scripts/pages/pages.css'))
  // Local mode has its own entry point. It cannot submit to the production API.
  for(const name of ['model.js','parse.js','time.js'])assets.set(name,await read('server/'+name))
  assets.set('local.js',await read('scripts/pages/local.js'))
  if(!assets.get('app.js').includes("'./account.js'"))throw Error('Missing account adapter')
  assets.set('local-app.js',assets.get('app.js').replace("'./account.js'","'./local.js'"))
  const localPolicy=policy.replace('connect-src '+apiOrigin,"connect-src 'none'").replace(' https://telegram.org/js/telegram-web-app.js','')
  assets.set('local.html',withPolicy(localPolicy)
    .replace('./app.js','./local-app.js')
    .replace('<title>Поручения','<title>Демо')
    .replace('<main hidden>',`<main hidden>
      <section class="localBanner"><div><strong>Демо · Локальная очередь</strong>
      <small>Другие сотрудники её не видят. Используйте вымышленные данные.</small></div>
      <a class="localExit" href="./index.html">Ко входу</a></section>`))
  await mkdir(output,{recursive:true})
  for(const [file,content] of assets)await writeFile(join(output,file),content)
  return {output,count:assets.size}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {output,count}=await buildPages(process.argv[2])
  console.log('Pages build:',output,count,'files')
}
