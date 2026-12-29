import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readRoute,publicRecipe,viewHash } from '../web/routes.mjs'
import { PRESETS } from '../src/presets.mjs'
import { VIEWS } from '../web/catalog.mjs'
import { CHANNELS } from '../validation/paired/experiment.mjs'
import { DESIGN,END } from '../src/transfer.mjs'

test('scale transfer links restore only held-out channels',()=>{
  for(const id of [DESIGN,END-1]){
    const hash=viewHash({id:'transfer',options:{channel:id}})
    assert.equal(hash,'#transfer?channel='+id)
    assert.deepEqual(readRoute(hash).options,{channel:id})
  }
  for(const id of [DESIGN-1,END,'0256','256&channel=257'])assert.equal(readRoute('#transfer?channel='+id),null)
})

test('all preset and instrument combinations round trip, including old bare fragments',()=>{
  for(const preset of PRESETS) for(const v of VIEWS) {
    const hash=viewHash({recipe:preset.id,id:v.id,options:{}})
    const r=readRoute(hash)
    assert.equal(r.id,v.id)
    assert.equal(r.recipe??PRESETS[0].id,preset.id)
  }
  for(const v of VIEWS) assert.equal(readRoute('#'+v.id).id,v.id)
})
test('only valid public selectors round trip and no private data enter links',()=>{
  assert.equal(readRoute('#replay?channel='+(CHANNELS-1)).options.channel,CHANNELS-1)
  assert.equal(readRoute('#replay?channel='+CHANNELS),null)
  assert.deepEqual(readRoute('#replay?channel=50895&replica=0').options,{channel:50895,replica:0})
  const state={recipe:'jump',id:'pairs',config:{length:123},options:{formatA:10,formatB:12,file:'board.s2p'}}
  assert.equal(viewHash(state),'#jump/pairs?formatA=10&formatB=12')
  for(const privatePart of [{source:{name:'sample.s4p'}},{study:{label:'temp'}},{modified:true}]) {
    const current={...state,...privatePart}
    assert.equal(publicRecipe(current),null)
    assert.equal(viewHash(current),'#pairs?formatA=10&formatB=12')
  }
  for(const hash of ['#replay?channel=131072','#replay?replica=2','#replay?channel=-1',
    '#pairs?formatA=9','#pairs?formatA=10&formatA=12','#pairs?formatB=08',
    '#replay?channel=','#replay?channel=1.5','#invalid/eye','#JUMP/eye','#jump/eye/trace','#constructor'])
    assert.equal(readRoute(hash),null,hash)
  for (const hash of ['#eye?file=x&rate=80','#pairs?formata=10','#pairs?unknown=1','#replay?formatA=12'])
    assert.equal(readRoute(hash),null)
})
