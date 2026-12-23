import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync} from 'node:fs'

// Tests and managed preview only. Never imported in the production Worker.
export function database(through='\uffff'){
  const local=new DatabaseSync(':memory:')
  local.exec('PRAGMA foreign_keys=ON')
  for(const name of readdirSync('drizzle').filter(s=>s.endsWith('.sql')&&s<=through).sort())local.exec(readFileSync('drizzle/'+name,'utf8'))
  function prepare(sql,args=[]){
    const query=local.prepare(sql)
    function all(){
      if(query.columns().length)return {results:query.all(...args),meta:{changes:0}}
      return {results:[],meta:{changes:query.run(...args).changes}}
    }
    return {bind:(...args)=>prepare(sql,args),all,first:()=>query.get(...args)??null,run:all}
  }
  return {prepare,batch(list){
    local.exec('BEGIN IMMEDIATE')
    try{const r=list.map(q=>q.all());local.exec('COMMIT');return r}
    catch(e){local.exec('ROLLBACK');throw e}
  },close:()=>local.close()}
}
