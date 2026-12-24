const label='[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const domain=new RegExp('^(?:'+label+'\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$','i')
const localSuffixes=new Set(['local','localhost','internal','lan','home','arpa','invalid','test','example','onion'])

// Accept only an HTTPS origin on the standard port. The same canonical value
// determines what the employee confirms and where requests are sent.
export function backendAddress(input){
  if(typeof input!=='string')return ''
  const value=input.trim()
  const match=/^https:\/\/([a-z0-9.-]{1,253})\/?$/i.exec(value)
  if(!match||!domain.test(match[1]))return ''
  const host=match[1].toLowerCase()
  if(localSuffixes.has(host.split('.').at(-1)))return ''
  return 'https://'+host
}

export function inviteAddress(hash){
  const values=new URLSearchParams(hash.slice(1))
  const [[name,value]=[]]=values
  return values.size===1&&name==='api'?backendAddress(value):''
}
