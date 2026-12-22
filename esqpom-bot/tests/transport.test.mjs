import test from 'node:test'
import assert from 'node:assert/strict'
import { harness } from './vm.mjs'

const msg = {chat:{id:101,type:'private'},from:{id:101},text:'/ping'}
const update = {update_id:1,message:msg}
const cb = {id:'button',from:msg.from,message:{chat:msg.chat},data:'ping||0'}
const button = {update_id:2,callback_query:cb}

test('A01 ping and callback are deduplicated under lock', () => {
  const {post,calls,props,api} = harness()
  assert.equal(calls.length,0)
  for(const u of [update,update,button,button]) assert.equal(post(u).html,'ok')
  assert.deepEqual(calls.map(c=>c.method),['sendMessage','answerCallbackQuery'])
  assert.equal(calls[0].payload.reply_markup.inline_keyboard[0][0].callback_data,cb.data)
  assert.equal(calls[1].payload.callback_query_id,cb.id)
  for(let i=3;i<=104;i++) post({...update,update_id:i})
  assert.equal(JSON.parse(props.PING_IDS).length,100)
  assert.equal(api.setWebhook().ok,true)
  assert.equal(calls.at(-1).payload.url,props.WEBAPP_URL+'/'+props.HOOK_PATH)
  assert.equal(calls.at(-1).payload.max_connections,1)
  api.deleteWebhook()
  assert.equal(calls.at(-1).payload.drop_pending_updates,false)
})

test('A02 reject wrong path, strangers, groups and malformed input', () => {
  const {post,calls,props} = harness()
  post(update,'bad')
  for(const message of [{...msg,chat:{...msg.chat,type:'group'}},
    {...msg,from:{id:999},chat:{id:999,type:'private'}},{...msg,text:'/other'}])
    post({...update,message})
  post({...button,callback_query:{...cb,from:{id:102}}})
  post({...update,update_id:1.5})
  post({...update,...button})
  post('{')
  props.HOOK_PATH=''
  post(update,'')
  assert.equal(calls.length,0)
})

test('A03 Telegram errors are sanitized without retry loops', () => {
  const {api,calls,props} = harness({fetch:()=>({status:429,body:{ok:false,
    description:props.BOT_TOKEN,parameters:{retry_after:18}}})})
  const result=api.telegram_('sendMessage',{})
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{ok:false,code:429,retryAfter:18})
  assert.equal(calls.length,1)
  const broken=harness({fetch:()=>{throw Error(props.BOT_TOKEN)}})
  assert.equal(broken.api.telegram_('sendMessage',{}).ok,false)
  assert.equal(JSON.stringify(broken.api.getWebhookInfo()).includes(props.BOT_TOKEN),false)
})

test('A04 pilot is closed before configuration', () => {
  const {post,calls,api,props}=harness({props:{MODE:'pilot'}})
  post(update)
  let count=0
  api.processUpdate_=()=>count++
  post(update)
  props.MODE='other'
  post(update)
  assert.equal(count,0)
  assert.equal(calls.length,0)
})
