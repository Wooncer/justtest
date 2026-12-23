import {mkdir,readFile,writeFile,cp,readdir} from 'node:fs/promises'
import {join} from 'node:path'
const read=path=>readFile(path,'utf8')
const manifest=JSON.parse(await read('.openai/hosting.json'))
if(!manifest.project_id||manifest.d1!=='DB'||manifest.static)throw Error('Missing DB or project binding')
const assets={}
for(const name of await readdir('web')){
 if(!/^[a-z-]+\.(?:html|js|css)$/.test(name))throw Error('Unexpected public asset '+name)
 assets['/'+name]=await read(join('web',name))
}
for(const name of ['/index.html','/deployment.js','/app.js','/tasks.js','/theme.js','/account.js','/style.css','/voice.js','/recorder.js','/review.js','/speech-worker.js','/speech-cache.js','/speech-client.js'])if(!assets[name])throw Error('Missing '+name)
let code=''
for(const name of ['util','time','model','parse','speech','access','queue','bot','resources','router']){
 let text=await read('server/'+name+'.js')
 const names=Array.from(text.matchAll(/^export (?:async )?(?:class|function|const) (\w+)/gm),m=>m[1])
 text=text.replace(/^import (\{[^}]+\}) from '\.\/(\w+)\.js'\s*$/gm,'const $1=__$2\n').replace(/^export /gm,'')
 code+='const __'+name+'=(()=>{\n'+text+'\nreturn {'+names.join(',')+'}\n})()\n'
}
code+='const assets='+JSON.stringify(assets)+'\nexport default {fetch(request,env){return __router.handle(request,env,assets)}}\n'
await mkdir('dist/server',{recursive:true})
await mkdir('dist/.openai',{recursive:true})
await cp('.openai/hosting.json','dist/.openai/hosting.json')
await cp('drizzle','dist/drizzle',{recursive:true})
await writeFile('dist/server/index.js',code)
await import('../dist/server/index.js')
console.log('Worker built with',Object.keys(assets).length,'assets')
