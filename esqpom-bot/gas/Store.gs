function schema_() {
  return {
    Tasks:'id owner kind doc due note status rev created started closed question answer raised first'.split(' '),
    Drafts:'userId id step kind doc due note ref taskRev rev expires'.split(' '),
    Events:'updateId taskId actorId at op from to'.split(' '),
    Inbox:['updateId','receivedAt'],
    Outbox:'id to payload state attempts nextAt leaseUntil leaseId code'.split(' ')
  }
}

function cell_(value) {
  if (value==null) return {}
  if (typeof value==='boolean') return {userEnteredValue:{boolValue:value}}
  if (Number.isFinite(value)) return {userEnteredValue:{numberValue:value}}
  return {userEnteredValue:{stringValue:String(value)}}
}

function store_(names,setup,work) {
  const lock=LockService.getScriptLock()
  if (!lock.tryLock(10000)) throw Error('Хранилище занято')
  try {
    const id=PropertiesService.getScriptProperties().getProperty('SHEET_ID')
    if (!id) throw Error()
    const service=Sheets.Spreadsheets
    const schema=schema_()
    const info=service.get(id,{fields:'sheets(properties(sheetId,title,gridProperties(rowCount)))'})
    const sheets={}, rows={}, positions={}, requests=[]
    for (const sheet of info.sheets||[]) sheets[sheet.properties.title]=sheet.properties
    const existing=names.filter(name=>sheets[name])
    const missing=names.filter(name=>!sheets[name])
    if (missing.length && !setup) throw Error()
    const ranges=existing.length ? service.Values.batchGet(id,{
      ranges:existing.map(name=>"'"+name+"'"),valueRenderOption:'UNFORMATTED_VALUE'
    }).valueRanges : []
    const textualIds=['id','userId','owner','actorId','taskId','updateId','to']
    const nullable=['due','started','closed','leaseUntil','code','nextAt','payload']
    existing.forEach((name,index)=>{
      const values=ranges[index].values || []
      const fields=schema[name]
      if (!values.length && setup) {
        write(name,0,fields)
        return
      }
      if (JSON.stringify(fields)!==JSON.stringify(values[0])) throw Error()
      rows[name]=[]
      positions[name]=new Map()
      for (let i=1;i<values.length;i++) {
        const cells=values[i]
        if (cells[0]==null || cells[0]==='') continue
        const row={}
        fields.forEach((field,j)=>{
          const value=cells[j]
          row[field]=(value==null || value==='') ? (nullable.includes(field)?null:'')
            : textualIds.includes(field)?String(value):value
        })
        rows[name].push(row)
        positions[name].set(row,i)
      }
      sheets[name].next=values.length
    })

    function write(name,rowIndex,values) {
      const sheet=sheets[name]
      const sheetId=sheet.sheetId
      if (rowIndex>=sheet.gridProperties.rowCount) {
        requests.push({appendDimension:{sheetId,dimension:'ROWS',length:100}})
        sheet.gridProperties.rowCount+=100
      }
      requests.push({updateCells:{start:{sheetId,rowIndex,columnIndex:0},
        rows:[{values:values.map(cell_)}],fields:'userEnteredValue'}})
    }
    function put(name,row,previous) {
      const index=previous ? positions[name].get(previous) : sheets[name].next++
      write(name,index,schema[name].map(field=>row[field]))
    }
    const result=work(rows,put)
    for (const title of missing) requests.push({addSheet:{properties:{title}}})
    if (requests.length) service.batchUpdate({requests},id)
    return missing.length ? false : result
  } catch (_) {
    throw Error('Ошибка доступа или записи в хранилище')
  } finally { lock.releaseLock() }
}

function setupStore_() {
  const names=Object.keys(schema_())
  if (!store_(names,true,()=>true)) store_(names,true,()=>true)
}

function transact_(updateId,now,build) {
  updateId=String(updateId)
  return store_(Object.keys(schema_()),false,(rows,put)=>{
    if (rows.Inbox.some(r=>r.updateId===updateId)) return {state:'duplicate',ids:[]}
    const delta=build({tasks:rows.Tasks,drafts:rows.Drafts,events:rows.Events,
      failed:rows.Outbox.filter(m=>m.state==='FAILED').length})
    for (const t of delta.tasks) put('Tasks',t,rows.Tasks.find(r=>r.id===t.id))
    for (const d of delta.drafts) put('Drafts',d,rows.Drafts.find(r=>r.userId===d.userId))
    for (const userId of delta.removeDrafts) {
      const prev=rows.Drafts.find(r=>r.userId===String(userId))
      if (prev) put('Drafts',{},prev)
    }
    for (const event of delta.events) put('Events',event)
    put('Inbox',{updateId,receivedAt:now})
    const ids=delta.messages.map((message,index)=>{
      const id=updateId+'-'+(index+1)
      put('Outbox',{id,to:String(message.chat_id),payload:JSON.stringify(message),
        state:'PENDING',attempts:0,nextAt:now,leaseUntil:null,leaseId:'',code:null})
      return id
    })
    return {state:'applied',ids}
  })
}

function claim_(now,limit) {
  return store_(['Outbox'],false,(rows,put)=>{
    const claimed=[]
    for (const m of rows.Outbox) {
      if (claimed.length>=limit) break
      if (!(m.state==='PENDING' && m.nextAt<=now || m.state==='SENDING' && m.leaseUntil<=now)) continue
      if (m.attempts>=3) {
        put('Outbox',{...m,state:'FAILED',leaseId:'',leaseUntil:null,nextAt:null},m)
        continue
      }
      const next={...m,state:'SENDING',attempts:m.attempts+1,leaseId:Utilities.getUuid(),leaseUntil:now+120000}
      put('Outbox',next,m)
      claimed.push({...next,payload:JSON.parse(m.payload)})
    }
    return claimed
  })
}

function settle_(id,leaseId,result,now) {
  return store_(['Outbox'],false,(rows,put)=>{
    const m=rows.Outbox.find(row=>row.id===id)
    if (!m || m.state!=='SENDING' || m.leaseId!==leaseId || now>=m.leaseUntil) return false
    const code=result.code||0
    const retry=code===429 || code===0 || (code>=500 && code<600)
    const next={...m,code,leaseUntil:null,leaseId:'',nextAt:null,state:'FAILED'}
    if (result.ok) {
      next.state='SENT'
      next.payload=null
    } else if (retry && m.attempts<3) {
      next.state='PENDING'
      const delay=code===429 && result.retryAfter>0 ? result.retryAfter : (m.attempts===1?60:180)
      next.nextAt=now+1000*delay
    }
    put('Outbox',next,m)
    return true
  })
}
