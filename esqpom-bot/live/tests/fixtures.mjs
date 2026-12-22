import {apply,categories} from '../server/model.js'
const profiles = [
  ['lead','lead','Андрей Волков'], ['helper','helper','Анна Орлова'],
  ['m1','manager','Максим Соколов'], ['m2','manager','Елена Морозова'],
  ['m3','manager','Илья Кузнецов'], ['m4','manager','Ольга Лебедева']
].map(([id,role,name])=>({id,role,name}))

export function seed(now) {
  let s={users:structuredClone(profiles),rev:0,tasks:[]}
  const rows=[
    ['m2',0,'018452',-47,'Паспорт на партию насосов НЦ-32. Приложить к заказу.','active'],
    ['m1',1,'018463',-12,'Нужна подписанная копия для бухгалтерии.','waiting'],
    ['m3',2,'018471',45,'Подготовить комплект к самовывозу со склада № 2.','dispute'],
    ['m4',0,'018475',45,'Приложить паспорт к отгрузочным документам.'],
    ['m2',1,'018478',95,'Скан с печатью в PDF.','active'],
    ['m1',2,'018490',160,'Согласовать время приезда водителя.'],
    ['lead',3,'018492',215,'Сверить количество мест с упаковочным листом.'],
    ['m4',1,'018493',310,'Подготовить копию для архива.','waiting'],
    ['m3',0,'018498',960,'Проверить серийный номер в паспорте.'],
    ['m2',2,'018501',1440,'Уточнить готовность заказа на складе.'],
    ['m4',0,'018401',-25,'Подготовить оригинал паспорта.','done'],
    ['m1',1,'018420',30,'Скан обеих страниц.','done']
  ]
  const base=Math.floor(now/900000)*900000
  rows.forEach(([author,c,number,m,note,status],i)=>{
    const at=base-(180-i*5)*60000
    s=apply(s,author,{type:'create',rev:s.rev,category:categories[c],number,note,due:base+m*60000},at)
    if(!status||status==='dispute')return
    const act=(type,delay,text)=>{
      const {id,rev}=s.tasks[i]
      s=apply(s,'helper',{type,id,rev,text},at+delay*60000)
    }
    act('take',15)
    if(status==='waiting')act('ask',25,i===1?'Подойдёт скан или нужен оригинал?':'За какой период нужна копия?')
    if(status==='done')act('finish',65)
  })
  const [a,b]=s.tasks.slice(2,4)
  return apply(s,'helper',{type:'dispute',id:a.id,rev:a.rev,other:b.id,otherRev:b.rev},base-600000)
}
