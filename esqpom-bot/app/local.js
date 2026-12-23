import {apply,visible} from './model.js'
import {parseFields} from './parse.js'
import {zone} from './time.js'

// Separate page and data adapter. No session, account requests or synchronisation.
export const setup=false
const key='dispatcher.justtest.esqpom.local.v1'
const me={id:'demo',role:'lead',name:'Тестовый руководитель'}
function example(){
  const now=Date.now()
  return apply({rev:0,users:[me],tasks:[]},me.id,{
    type:'create',rev:0,action:'Подготовить паспорт',category:'Паспорт',
    company:'ООО «Пример»',number:'ДЕМО-01',due:now+7200000,note:'Пример поручения. Создайте своё кнопкой микрофона.'
  },now)
}
export function account({refresh,show,modal,notify}){
  let state
  try{
    const saved=JSON.parse(localStorage.getItem(key))
    if(saved?.users?.[0]?.id===me.id&&Array.isArray(saved.tasks))state=saved
  }catch{}
  state??=example()
  async function request(path,body){
    if(path==='/api/voice/parse')return parseFields({},{},body.text)
    if(path==='/api/action'){
      try{state=apply(state,me.id,body,Date.now())}
      catch(e){throw Object.assign(e,{status:400})}
      try{localStorage.setItem(key,JSON.stringify(state))}
      catch{notify('Хранилище недоступно. Изменения останутся только до перезагрузки.')}
    }else if(path!=='/api/state')throw Error('Недоступно в локальном режиме.')
    return {...visible(state,me.id),me,timezone:zone({}),voice:false,speech:false,localOnly:true}
  }
  function profile(){
    const theme=window.dispatcherTheme
    show('Тестовый руководитель',`<p>Локальная очередь. Данные видны только в этом браузере и не отправляются в рабочую очередь.</p>
      <h3>Тема оформления</h3><div class="themes">
      <button data-mode="auto">Авто</button><button data-mode="light">Светлая</button><button data-mode="dark">Тёмная</button>
      </div><a href="./index.html" class="localExit">Вернуться ко входу</a>`)
    const buttons=modal.querySelectorAll('[data-mode]')
    const update=()=>buttons.forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===theme.mode))
    buttons.forEach(b=>b.onclick=()=>{theme.choose(b.dataset.mode);update()})
    update()
  }
  return {request,start:refresh,profile}
}
