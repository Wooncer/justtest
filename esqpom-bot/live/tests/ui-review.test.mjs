import test from 'node:test'
import assert from 'node:assert/strict'
import {review} from '../web/review.js'
import {taskFilter} from '../web/tasks.js'

function setup(t,recording){
  const values={},nodes={},saved=[]
  const get=key=>nodes[key]??={dataset:{}}
  for(const key of ['action','company','date','time','category','number','note']){
    values[key]={value:'',validity:{valid:true},setCustomValidity(text){this.validity.valid=!text}}
  }
  const required=['action','date','time','category','number'].map(k=>values[k])
  const form={elements:values,querySelector:get,querySelectorAll:q=>q===':required'?required:[],
    reportValidity:()=>required.every(input=>input.validity.valid&&input.value)}
  const modal=new EventTarget()
  modal.querySelector=()=>form
  const close=()=>modal.dispatchEvent(new Event('close'))
  globalThis.document=new EventTarget()
  t.after(()=>delete globalThis.document)
  Object.assign(get('audio'),{pause(){this.paused=true},load(){},removeAttribute(){delete this.src}})
  let html
  review({fields:{category:'Паспорт',due:Date.parse('2099-01-01T12:00Z')},recording,
    raw:'<текст>',timezone:'UTC+3',categories:['Паспорт'],show:(_,body)=>html=body,modal,
    save:async value=>saved.push(value)})
  return {values,get,saved,html,close}
}
test('review highlights missing data, does not save on dismissal, releases playback',t=>{
  const {values,get,saved,html,close}=setup(t,new Blob(['audio']))
  assert.match(html,/Запись и расшифровка/)
  assert(!html.includes('<текст>'))
  assert.equal(get('.note').textContent,'<текст>')
  assert.equal(values.time.value,'15:00')
  assert.match(get('.reviewHint').textContent,/Заполните/)
  assert.match(get('audio').src,/^blob:/)
  close()
  assert.equal(get('audio').src,undefined)
  assert.equal(get('audio').paused,true)
  assert.equal(saved.length,0)
})
test('explicit confirmation only, no number, optional company and double tap',async t=>{
  const {values,get,saved,html}=setup(t)
  assert.match(html,/Исходная расшифровка/)
  const confirm=get('.primary').onclick
  await confirm()
  assert.equal(saved.length,0)
  values.action.value='Выдать паспорт'
  get('[data-no-number]').onclick()
  await Promise.all([confirm(),confirm()])
  assert.equal(saved.length,1)
  assert.equal(saved[0].number,'Без номера')
  assert.equal(saved[0].company,'')
  assert.equal(saved[0].due,Date.parse('2099-01-01T12:00Z'))
  assert(!('recording' in saved[0]))
  assert(taskFilter('выдать',()=>({}))(saved[0]))
  assert(taskFilter('елка',()=>({}))({...saved[0],company:'ИП Ёлка'}))
})
