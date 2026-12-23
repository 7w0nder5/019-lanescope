import { simulate,summary } from '../src/link.mjs'
import { readNetwork } from '../src/mixed.mjs'
import { viewInfo } from './catalog.mjs'
import { eyes } from './eyes.mjs'
import { channels } from './channels.mjs'
import { frontend } from './frontend.mjs'
import { digital } from './digital.mjs'
import { detection } from './detection.mjs'
import { statistics } from './statistics.mjs'
import { validation } from './validation.mjs'
import { evidence } from './evidence.mjs'

const routes=[eyes,channels,frontend,digital,detection,statistics,validation]

export function createEngine(records=evidence) {
  let link=null,stamp='',network=null
  const cache=new Map()
  function memo(key,calculate) {
    if (!cache.has(key)) cache.set(key,calculate())
    return cache.get(key)
  }
  function run(request) {
    const {id,lang,config,options={},source}=request
    const view=viewInfo(id)
    const t=(zh,en)=>lang==='zh'?zh:en
    const key=JSON.stringify(config)
    if (source!==undefined||stamp!==key||!link) {
      const next=source===undefined?network:source===null?null:readNetwork(source.text,source.ports,source.order)
      const result=simulate(config,next)
      link=result
      network=next
      stamp=key
      cache.clear()
    }
    const model=routes[view.group]({id,lang,t,link,options,evidence:records,memo})
    const raw=summary(link)
    return {model,summary:raw,points:network?.sweep.s.length??0}
  }
  return {run,link:()=>link}
}
