import {categories} from './model.js'
import {offset,zone} from './util.js'
const dayMs=86400000
const digits='ноль нуль один одна два две три четыре пять шесть семь восемь девять'.split(' ')
const values=[0,0,1,1,2,2,3,4,5,6,7,8,9]
function spokenNumbers(s){
  const words=['десять','одиннадцать','двенадцать','тринадцать','четырнадцать','пятнадцать','шестнадцать','семнадцать','восемнадцать','девятнадцать','двадцать','тридцать','сорок','пятьдесят','шестьдесят','семьдесят','восемьдесят','девяносто','сто','двести','триста','четыреста','пятьсот','шестьсот','семьсот','восемьсот','девятьсот']
  const dict=Object.fromEntries([...digits,...words].map((w,i)=>[w,[...values,10,11,12,13,14,15,16,17,18,19,20,30,40,50,60,70,80,90,100,200,300,400,500,600,700,800,900][i]]))
  return s.replace(new RegExp('(?<![а-я])(?:'+Object.keys(dict).join('|')+')(?:[ -]+(?:'+Object.keys(dict).join('|')+'))*(?![а-я])','gu'),phrase=>{
    const nums=phrase.split(/[ -]+/).map(x=>dict[x])
    let out='',part=null,prev=0
    for(const n of nums){
      if(part!==null&&((prev>=100&&n>0&&n<100)||(prev>=20&&prev<100&&n>0&&n<10)))part+=n
      else {if(part!==null)out+=part;part=n}
      prev=n
    }
    return out+part
  })
}
export function localDue(env,ts){
  const d=new Date(ts+offset(env)*3600000)
  return d.toISOString().slice(0,10).split('-').reverse().join('.')+' в '+d.toISOString().slice(11,16)+' ('+zone(env)+')'
}
// Extract the organisation before interpreting dates and numbers inside its name.
function splitCompany(text){
  const prefix=/(?<![\p{L}\d])(?:(?:для|на|в)\s+)?(?:(компани[ияю])\s*[:—-]?\s*)?(?:(ООО|ПАО|АО|ИП)(?!\p{L})\s*)?(?:[«„“"]([^«»„“”"]{1,160})[»“”"]|(?=\p{L}))/iu
  // Require a legal form, a company marker or explicit quotation marks.
  const start=text.search(/(?<![\p{L}\d])(?:(?:для|на|в)\s+)?(?:компани[ияю](?!\p{L})|(?:ООО|ПАО|АО|ИП)(?!\p{L})|[«„“"])/iu)
  if(start<0)return {rest:text}
  const segment=text.slice(start)
  const m=segment.match(prefix)
  if(!m||m.index!==0||!(m[1]||m[2]||m[3]))return {rest:text}
  const tail=segment.slice(m[0].length)
  const name=m[3]||tail.split(/[,;.!?№#]|\s+(?=(?:по|номер\p{L}*|заказ\p{L}*|сч[её]т\p{L}*|документ\p{L}*|без номера|на|сегодня|завтра|послезавтра|в|до|к|через|утром|вечером|примечание|заметка|подготовь\p{L}*|отправь\p{L}*|сделай\p{L}*|коммерческ\p{L}* предложение|договор\p{L}*|спецификаци\p{L}*|паспорт|отгрузка|копия)(?!\p{L})|(?:\p{L}{0,5}-?)?\d)/iu)[0]
  if(!name.trim()||/^(?:завтра|сегодня|послезавтра|по|номер|к|до|через)(?:\s|$)/iu.test(name))return {rest:text}
  const company=[m[2]?.toUpperCase(),m[3]?'«'+name.trim()+'»':name.trim()].filter(Boolean).join(' ')
  if(company.length>160)return {rest:text}
  return {company,rest:text.slice(0,start)+' '+tail.slice(m[3]?0:name.length)}
}
export function parseFields(env,prev,raw,now=Date.now()){
  const data={...prev}
  const text=raw.trim()
  const step=prev.step
  if(step==='note'){data.note=text.slice(0,800);return data}
  let content=text
  const initial=!step||step==='initial'
  if(initial){
    const note=content.match(/(?:^|\s)(?:примечание|заметка|комментарий)\s*[:—-]?\s+(.+)$/isu)
    if(note){data.note=note[1].trim();content=content.slice(0,note.index)}
    const {company,rest}=splitCompany(content)
    if(company)data.company=company
    content=rest
  }
  const normalized=spokenNumbers(content.toLowerCase().replace(/ё/g,'е').replace(/\bno\.?\s*/g,'№'))
  let s=normalized.replace(/(\d{1,2})\s+час(?:ам|а|ов)?\s+(\d{1,2})\s*мин(?:ут[ыа]?)?/g,'$1:$2')
  s=s.replace(/(?<![а-я])((?:в|к|до)\s+)(\d{1,2})\.(\d{2})(?![\d.])/gu,'$1$2:$3')
  const cat=['паспорт','упд|у\\s+п\\s+д|универсальн[а-я]* передаточ','отгру|отправк|самовывоз','друго|прочему|прочее'].findIndex(p=>new RegExp(p).test(s))
  if(cat>=0)data.category=categories[cat]
  const base=new Date(now+offset(env)*3600000)
  const start=Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),base.getUTCDate())-offset(env)*3600000
  let date,clock,relative
  s=s.replace(/через\s+(полчаса|час|\d{1,3}\s*(?:мин(?:ут[аыу]?)?|ч(?:ас(?:а|ов)?)?))(?![а-я])/u,(_,input)=>{
    const minutes=input==='полчаса'?30:input==='час'?60:parseInt(input)*(input.includes('ч')?60:1)
    if(minutes>0)relative=Math.ceil((now+minutes*60000)/60000)*60000
    return ' '
  })
  s=s.replace(/послезавтра|завтра|сегодня/gu,w=>{date=start+(w==='послезавтра'?2:w==='завтра'?1:0)*dayMs;return ' '})
  s=s.replace(/(?<![\d.])(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?![\d.])/u,(_,dd,mm,yyyy)=>{
    const yr=yyyy?(+yyyy<100?2000+ +yyyy:+yyyy):base.getUTCFullYear()
    const d=new Date(Date.UTC(yr,+mm-1,+dd))
    date=d.getUTCMonth()===+mm-1&&d.getUTCDate()===+dd?d.getTime()-offset(env)*3600000:NaN
    if(!yyyy&&date<start&&Number.isFinite(date)){
      d.setUTCFullYear(yr+1)
      date=d.getUTCMonth()===+mm-1?d.getTime()-offset(env)*3600000:NaN
    }
    return ' '
  })
  const hourWords={часу:1,двум:2,трем:3,четырем:4,пяти:5,шести:6,семи:7,восьми:8,девяти:9,десяти:10,одиннадцати:11,двенадцати:12,пятнадцати:15,шестнадцати:16,семнадцати:17,восемнадцати:18}
  s=s.replace(/(?:^|\s)(к|до|в)\s+([а-я]+)/g,(all,prep,n)=>Object.hasOwn(hourWords,n)?' '+prep+' '+hourWords[n]:all)
  s=s.replace(/(?<![а-я0-9])(?:(?:в|до|на|к)\s*)?(\d{1,2}):(\d{2})(?!\d)|(?<![а-я0-9])(?:в|до|на|к)\s*(\d{1,2})(?![\d:])(?:\s*час(?:ам|а|ов)?)?/u,(all,h,m,a)=>{
    let hr=Number(h??a)
    if(hr<12&&/вечер|дня/.test(s))hr+=12
    clock=hr<=23&&Number(m||0)<60?(hr*60+Number(m||0))*60000:NaN
    return ' '
  })
  if(clock===undefined&&step==='due'&&/^\s*\d{1,2}\s*$/.test(s)&&Number(s)<24){clock=Number(s)*3600000;s=''}
  if(clock===undefined&&/утром|к утру|в полдень|вечером|к вечеру|до конца дня/.test(s)){
    clock=(/утром|к утру/.test(s)?9:/полдень/.test(s)?12:18)*3600000
  }
  if(date!==undefined){data.date=Number.isFinite(date)?date:null;delete data.due}
  if(clock!==undefined)data.clock=Number.isFinite(clock)?clock:null
  if(relative)data.due=relative
  else if(Number.isFinite(data.clock)&&data.date!==null){
    data.due=(data.date??start)+data.clock
  }
  if(!Number.isFinite(data.due)||data.due<=now||data.due>now+366*dayMs){
    if(data.due<=now&&data.date<start)delete data.date
    delete data.due
  }
  if(/без номер|нет номер/.test(s))data.number='Без номера'
  else{
    const named=s.match(/(?:№|номер(?:у|ом|а)?|заказ(?:у|а)?|счет(?:у|а)?|документ(?:у|а)?|заявк[аеу]|накладн[а-я]*)\s*[:№#-]*\s*([а-яa-z]{0,6}[-/]?\d[а-яa-z0-9/\-]{0,39})(?![\w/а-я-])/iu)
    const list=s.match(/(?<![а-яa-z\d/.-])[а-яa-z]{0,5}[-/]?\d[а-яa-z\d/-]{0,39}(?![а-яa-z\d/.-])/giu)||[]
    const n=named?.[1]||((!prev.number||step==='number')&&list.length===1?list[0]:null)
    if(n&&n.length<=40)data.number=n.toUpperCase()
    else if(step==='number'&&!n&&s.trim()&&s.trim().length<=40&&!/\s/.test(s.trim()))data.number=text.slice(0,40)
  }
  if(initial){
    let action=s
      .replace(/(?:утром|к утру|в полдень|вечером|к вечеру|до конца дня|без номера|нет номера)/gu,' ')
    if(data.number&&data.number!=='Без номера'){
      const token=data.number.toLowerCase().replaceAll('-','\\-')
      action=action.replace(new RegExp('(?<![а-яa-z0-9])(?:по\\s+)?(?:(?:заказ[ау]?|счет[ау]?|документ[ау]?|заявк[аеу]|накладн[а-я]*)\\s*)?(?:номер(?:у|ом|а)?\\s*)?[:№#-]*\\s*'+token+'(?![а-яa-z0-9])','i'),' ')
    }
    // Restore original case and spelling for surviving words.
    const original=content.match(/[\p{L}\d]+/gu)||[]
    const spellings=new Map(original.map(word=>[word.toLowerCase().replace(/ё/g,'е'),word]))
    action=action.replace(/[\p{L}\d]+/gu,w=>spellings.get(w)||w)
      .replace(/\s+/gu,' ').replace(/^[\s,.:;—-]+|[\s,.:;—-]+$/gu,'').replace(/\s+([,.;])/g,'$1')
    if(action){
      data.action=action.slice(0,240)
      if(action.length>240)data.note=[action.slice(240),data.note].filter(Boolean).join('\n').slice(0,800)
    }
  }
  return data
}
export function nextStep(data,now=Date.now()){
  if(!categories.includes(data.category))return 'category'
  if(!data.number)return 'number'
  if(!data.due||data.due<=now)return 'due'
  if(data.category==='Другое'&&(!data.action||data.action.toLowerCase()==='другое')&&(!data.note||data.note.toLowerCase()==='другое'))return 'note'
  return 'confirm'
}
export function describe(env,d){
  return [d.category+' № '+d.number,d.action,d.company,localDue(env,d.due),d.note].filter(Boolean).join('\n')
}
