import test from 'node:test'
import assert from 'node:assert/strict'
import {harness} from './vm.mjs'

const ctx={tz:'Asia/Omsk',formatDue:(ms,tz)=>tz==='Asia/Omsk'?'12.01.2031 11:00':'bad',
  users:{987654:{name:'Роман'}},kinds:{pass:'Паспорт',upd:'Копия УПД',ship:'Уточнить отгрузку'}}
const task={id:'T123',owner:'987654',rev:2,kind:'pass',status:'NEW',doc:'001',due:1,note:'<a> &'}
const render=(screen,data)=>structuredClone(harness().api.render_({to:'987654',screen,data},ctx))
const buttons=v=>v.reply_markup.inline_keyboard.flat()

test('C01 role menus and explicit actions',()=>{
  for(const [role,labels] of Object.entries({lead:['Новое','Мои','Контроль'],manager:['Новое','Мои'],
    helper:['Очередь','Ожидают ответа']}))
    assert.deepEqual(buttons(render('home',{role})).map(b=>b.text),labels)
  const card=render('card',{task,actions:['take','raise']})
  assert.deepEqual(buttons(card).map(b=>b.text),['Взять','Решение руководителя'])
  assert.match(card.text,/^T123.*Новое.*12\.01\.2031 11:00/)
})
test('C02 literal text, local deadline and confirmation',()=>{
  const v=render('check',{draft:{...task,id:'D33'}})
  for(const s of ['001','<a> &','12.01.2031 11:00','Asia/Omsk','/new']) assert.ok(v.text.includes(s))
  assert.ok(!('parse_mode' in v))
  assert.deepEqual(buttons(v).map(b=>b.callback_data),['confirm|D33|2','cancel|D33|2'])
})
test('C03 callback and message bounds',()=>{
  const v=render('card',{task:{...task,note:'я'.repeat(5000)},actions:['take']})
  assert.ok(v.text.length<=4096)
  assert.equal(buttons(v)[0].callback_data,'take|T123|2')
  assert.ok(Buffer.byteLength(buttons(v)[0].callback_data)<=64)
  assert.ok(!render('card',{task:{...task,id:'T'.repeat(70)},actions:['take']}).reply_markup)
})
test('C04 pagination, empty list, pair and privacy',()=>{
  const list={title:'Очередь',items:[],op:'queue',page:1,pages:1}
  assert.match(render('list',list).text,/задач нет/i)
  const page=render('list',{...list,page:2,pages:3,items:[task]})
  assert.deepEqual(buttons(page).map(b=>b.callback_data),['open|T123|2','queue|1|0','queue|3|0'])
  const control=render('control',{open:2,waiting:0,late:1,doneToday:0,conflicts:[[task,{...task,id:'T9'}]]})
  assert.deepEqual(buttons(control).map(b=>b.callback_data).filter(s=>s.startsWith('first|')),['first|T123|2','first|T9|2'])
  for(const v of [page,control,render('card',{task,actions:[]})]) assert.ok(!v.text.includes('987654'))
})
