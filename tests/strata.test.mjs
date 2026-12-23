import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { groupedContrast,poolContrast } from '../src/strata.mjs'
import { contrast } from '../web/contrast.mjs'
const data=JSON.parse(readFileSync('validation/paired/summary.json'))
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-14)

test('one stratum [-1,0,+3] reproduces the sample mean and its standard error',()=>{
  const row={n:3,sum:2,squares:10,saved:1,added:3,better:1,worse:1}
  const result=poolContrast([row],10)
  close(result.delta,2/30)
  close(result.se,Math.sqrt(13/9)/10)
  assert.equal(result.ties,1)
  assert.throws(()=>poolContrast([{...row,squares:0}],10))
  assert.throws(()=>poolContrast([row,{...row,n:4}],10))
})

test('DFE minus FFE matches the opposite comparison and reverses both confidence bounds',()=>{
  const {total:a}=groupedContrast(data)
  const r=data.receivers.linear.pairedVsDfe
  assert.equal(a.better,r.worse)
  assert.equal(a.worse,r.better)
  assert.equal(a.ties,r.ties)
  assert.equal(a.added-a.saved,data.receivers.dfe.errors-data.receivers.linear.errors)
  close(a.delta,-r.meanDelta)
  close(a.lo,-r.confidence95[1])
  close(a.hi,-r.confidence95[0])
})

test('all 27 combinations partition the paired samples by baud and length',()=>{
  const v=[-1,0,1]
  for(const ctleBand of v) for(const adcBand of v) for(const rjBand of v) {
    const options={ctleBand,adcBand,rjBand}
    const {total,cells}=groupedContrast(data,options)
    const n=data.perCell*2**Object.values(options).filter(v=>v===-1).length
    assert.equal(total.channels,n*16)
    assert.ok(cells.every(r=>r.channels===n))
    for(const key of ['added','saved','better','worse','ties'])
      assert.equal(total[key],cells.reduce((a,r)=>a+r[key],0))
    const page=contrast((a,b)=>b,data,options)
    assert.equal(page.detail.rows.length,17)
    assert.equal(page.plots.length,3)
    if(n===data.perCell) for(const [i,r] of cells.entries()) {
      const row=data.stratumMeans[i+(ctleBand<<4)+(adcBand<<5)+(rjBand<<6)]
      close(r.delta,row[2]-row[1])
    }
  }
  assert.throws(()=>groupedContrast(data,{adcBand:2}))
})
