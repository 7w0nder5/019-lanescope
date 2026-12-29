// Public URLs carry built-in identifiers and archived selectors
// only. Project files, measurements and manual link settings stay in memory.
import { PRESETS } from '../src/presets.mjs'
import { VIEWS } from './catalog.mjs'
// The UI does not bundle the receiver a second time. The route test checks
// this limit against the archived experiment's channel count.
const CHANNELS=131072

const fraction=n=>[8,10,12,13,14,15].includes(n)
const controls=new Map([
  ['pairs',[['formatA',fraction],['formatB',fraction]]],
  ['transfer',[['channel',n=>n>=256&&n<768]]],
  ['replay',[['channel',n=>n>=0&&n<CHANNELS],['replica',n=>n===0||n===1]]]
])

export function readRoute(hash) {
  const [path,query,extra]=hash.slice(1).split('?')
  const parts=path.split('/')
  const id=parts.pop()
  const recipe=parts.length===1?parts[0]:null
  if (extra!==undefined||parts.length>1||!VIEWS.some(v=>v.id===id)||
      (recipe!==null&&!PRESETS.some(p=>p.id===recipe))) return null
  const params=new URLSearchParams(query)
  const options={}
  const validKeys=controls.get(id)??[]
  for (const key of params.keys()) if (!validKeys.some(([name])=>name===key)) return null
  for (const [name,valid] of validKeys) {
    const values=params.getAll(name)
    if (!values.length) continue
    const n=Number(values[0])
    if (values.length!==1||!Number.isSafeInteger(n)||String(n)!==values[0]||!valid(n)) return null
    options[name]=n
  }
  return {id,recipe,options}
}

export function publicRecipe(state) {
  return !state.source&&!state.modified&&!state.study&&PRESETS.some(p=>p.id===state.recipe)?state.recipe:null
}

export function viewHash(state,id=state.id,options=state.options) {
  const recipe=publicRecipe(state)
  const path=recipe&&recipe!==PRESETS[0].id?recipe+'/'+id:id
  const params=new URLSearchParams()
  for(const [key,valid] of controls.get(id)??[]) {
    const value=options?.[key]
    if (Number.isSafeInteger(value)&&valid(value)) params.set(key,value)
  }
  return '#'+path+(params.size?'?'+params:'')
}
