import assert from 'node:assert/strict'

export function fakeSheets(){
  const db={sheets:[],writes:0,rows(name){return this.sheets.find(s=>s.properties.title===name).rows}}
  db.service={Spreadsheets:{
    get(id){assert.equal(id,'sheet');return {sheets:db.sheets.map(s=>({properties:structuredClone(s.properties)}))}},
    Values:{batchGet(id,options){
      assert.equal(options.valueRenderOption,'UNFORMATTED_VALUE')
      return {valueRanges:options.ranges.map(name=>({values:structuredClone(db.rows(name.replaceAll("'","")))}))}
    }},
    batchUpdate(body,id){
      assert.equal(id,'sheet')
      db.writes++
      const fail=db.fail
      db.fail=null
      if(fail==='before') throw Error('before')
      const sheets=structuredClone(db.sheets)
      for(const {addSheet,appendDimension,updateCells} of body.requests){
        if(addSheet){
          const p=addSheet.properties
          sheets.push({properties:{sheetId:sheets.length,title:p.title,gridProperties:{rowCount:2}},rows:[]})
          continue
        }
        if(appendDimension){
          assert.equal(appendDimension.dimension,'ROWS')
          sheets[appendDimension.sheetId].properties.gridProperties.rowCount+=appendDimension.length
          continue
        }
        assert.equal(updateCells.fields,'userEnteredValue')
        const {rowIndex,sheetId,columnIndex}=updateCells.start
        assert.equal(columnIndex,0)
        const s=sheets[sheetId]
        for(const [i,row] of updateCells.rows.entries()){
          assert.ok(rowIndex+i<s.properties.gridProperties.rowCount)
          s.rows[rowIndex+i]=row.values.map(({userEnteredValue:v})=>{
            if(!v)return null
            assert.ok(['stringValue','numberValue','boolValue'].includes(Object.keys(v)[0]))
            return Object.values(v)[0]
          })
        }
      }
      db.sheets=sheets
      if(fail==='after') throw Error('after')
    }
  }}
  return db
}
