import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { formatPairs } from '../tools/pairs.mjs'
import { pairPage } from '../web/pairs.mjs'
import { chartCsv } from '../web/util.mjs'

const read=name=>JSON.parse(readFileSync(new URL('../validation/precision/'+name+'.json',import.meta.url)))
const precision=read('summary')
const original=read('comparison')
const record=formatPairs(precision)
const get=(a,b)=>record.rows.find(r=>r.a===a&&r.b===b)
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-15,[x,y].join(' vs '))

test('selected-format contrasts agree with independent Python on the holdout',()=>{
  assert.equal(record.selected,original.selected)
  for(const fraction of record.formats) {
    const row=get(record.selected,fraction)
    const ref=original.versus[fraction]
    assert.equal(row.difference,ref.difference)
    for(const k of ['lo','hi','delta']) close(row[k],ref[k])
  }
  const {bins}=get(record.selected,14)
  for(const [side,ref] of [[0,original.noClips14],[2,original.clipped14]]) {
    const u=bins[side],v=bins[side+1]
    assert.equal(u.frames+v.frames,ref.frames)
    assert.equal(u.a+v.a-u.b-v.b,ref.difference)
  }
})
test('small signed differences and empty groups stay distinct on screen and in CSV',()=>{
  const first=pairPage((zh,en)=>en,record).plots[0]
  assert.deepEqual(first.valueLabels,['+116','—','-1,355,524','—'])
  const rows=chartCsv(first).trim().split('\r\n')
  assert.equal(rows[1],'"Neither","0","116"')
  assert.equal(rows[3],'"B only","2","-1355524"')
})
test('all ordered pairs conserve held-out errors and reverse their signs',()=>{
  assert.equal(record.rows.length,36)
  for(const x of record.rows) {
    const y=get(x.b,x.a)
    assert.equal(x.difference+y.difference,0)
    close(x.hi,-y.lo)
    assert.equal(x.better,y.worse)
    assert.equal(x.ties,y.ties)
    if (x.a===x.b) assert.equal(x.ties,x.channels)
    for (const [i,j] of [[0,0],[1,2],[2,1],[3,3]]) {
      assert.equal(x.bins[i].frames,y.bins[j].frames)
      assert.equal(x.bins[i].a,y.bins[j].b)
    }
    if (x.b===14) {
      const reference=precision.holdout.rows.find(r=>r.fraction===x.a)
      for(const k of ['delta','se','lo','hi','better','worse','ties']) assert.equal(x[k],reference[k])
    }
    const m=pairPage((zh,en)=>en,record,{formatA:x.a,formatB:x.b})
    assert.equal(m.detail.rows.length,4)
    assert.doesNotMatch(JSON.stringify(m),/NaN|Infinity|undefined/)
    for (const [i,bin] of x.bins.entries()) assert.equal(m.detail.rows[i].at(-1)==='—',bin.frames===0)
  }
  assert.throws(()=>pairPage(z=>z,record,{formatA:9}),RangeError)
})
