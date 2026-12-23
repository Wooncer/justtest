import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {localFields,quickDue,taskFilter} from '../web/tasks.js'

const themeSource=readFileSync(new URL('../web/theme.js',import.meta.url),'utf8')
function boot(storage){
  const events={},dataset={}
  const media={matches:true,addEventListener(type,fn){events[type]=fn}}
  const window={matchMedia:()=>media}
  const telegram={colorScheme:'light',onEvent(type,fn){events[type]=fn}}
  runInNewContext(themeSource,{window,document:{documentElement:{dataset}},localStorage:storage})
  return {theme:window.dispatcherTheme,telegram,events,media,dataset}
}
test('manual theme takes precedence and persists at login, auto follows Telegram then OS',()=>{
  const saved=new Map()
  const storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}
  const {theme,telegram,events,media,dataset}=boot(storage)
  assert.equal(dataset.theme,'dark')
  theme.connect(telegram)
  assert.equal(dataset.theme,'light')
  theme.choose('dark')
  media.matches=false
  events.change()
  events.themeChanged()
  assert.equal(dataset.theme,'dark')
  assert.equal(boot(storage).dataset.theme,'dark')
  theme.choose('light')
  telegram.colorScheme='dark'
  events.themeChanged()
  assert.equal(dataset.theme,'light')
  assert.equal(boot(storage).dataset.theme,'light')
  theme.choose('auto')
  assert.equal(dataset.theme,'dark')
  telegram.colorScheme=undefined
  events.themeChanged()
  assert.equal(dataset.theme,'light')
  media.matches=true
  events.change()
  assert.equal(dataset.theme,'dark')
  assert.deepEqual([...saved],[['dispatcher.theme','auto']])
})
test('unavailable storage keeps theme in memory',()=>{
  const denied=()=>{throw Error('access denied')}
  const {theme,telegram,dataset}=boot({getItem:denied,setItem:denied})
  theme.choose('dark')
  theme.connect(telegram)
  assert.equal(theme.mode,'dark')
  assert.equal(dataset.theme,'dark')
})
test('quick deadlines use device calendar and roll across year boundary',()=>{
  const now=+new Date(2026,11,31,23,36)
  for(const [choice,time] of [['one','00:36'],['two','01:36'],['tomorrow','10:00']])
    assert.deepEqual(localFields(quickDue(choice,now)),{date:'2027-01-01',time})
})
test('queue search handles copied numbers, notes, category and author within the supplied list',()=>{
  const tasks=[{number:'00123',category:'Паспорт',author:'a',note:'Приёмка  завтра'}]
  const user=id=>({name:'Орлов Павел'})
  for(const q of ['№00123',' №  00123 ','ПРИЕМКА завтра','паспорт','Орлов',''])
    assert.deepEqual(tasks.filter(taskFilter(q,user)),tasks)
  assert.deepEqual(tasks.filter(taskFilter('00124',user)),[])
})
