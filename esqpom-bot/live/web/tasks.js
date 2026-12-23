export function quickDue(choice,now=Date.now()){
  if(choice==='tomorrow'){
    const d=new Date(now)
    d.setDate(d.getDate()+1)
    d.setHours(10,0,0,0)
    return d
  }
  return new Date(now+(choice==='two'?2:1)*3600000)
}
export function localFields(d){
  const iso=new Date(+d-d.getTimezoneOffset()*60000).toISOString()
  return {date:iso.slice(0,10),time:iso.slice(11,16)}
}
const fold=s=>s.trim().toLowerCase().replaceAll('ё','е').replace(/\s+/gu,' ')
export function taskFilter(query,user){
  const q=fold(query.replace(/^\s*№\s*/u,''))
  return task=>!q||[task.number,task.action,task.company,task.category,task.note,user(task.author).name].some(s=>fold(s??'').includes(q))
}
