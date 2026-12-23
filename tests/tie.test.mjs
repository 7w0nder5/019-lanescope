import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tiedPaths } from '../web/tie.mjs'
import { grayCode } from '../src/symbols.mjs'
const proof=JSON.parse(readFileSync('validation/population/exact.json'))
const run=opts=>tiedPaths((_,en)=>en,proof,opts)
const affected=proof.window.filter(r=>r.slope!==0)

test('the predictions are cyclic shifts over four identical observations',()=>{
  assert.deepEqual(affected.map(x=>x.i),[1475,1476,1477,1478])
  assert.equal(new Set(affected.map(x=>x.observation)).size,1)
  const a=affected.map(x=>x.left)
  assert.deepEqual(affected.map(x=>x.right),a.slice(1).concat(a[0]))
  assert.equal(affected.at(-1).prefix,0)
  assert.equal(run().metrics[3].value,'Tie')
})

test('only two differing decisions contribute to the archived bit delta',()=>{
  const changed=affected.filter(x=>x.a!==x.b)
  assert.equal(changed.length,2)
  const errors=key=>changed.reduce((s,r)=>s+[0,1,1,2][grayCode(r.tx)^grayCode(r[key])],0)
  assert.equal(errors('a')-errors('b'),proof.jsErrors-proof.independentErrors)
})

for (const {i} of affected) test('recompute both squared costs after perturbing sample '+i,()=>{
  for(const change of [-.25,-.01,0,.01,.25]) {
    const q=run({tieIndex:i,tieChange:change})
    let sum=0
    for (const [k,r] of proof.window.entries()) {
      const x=r.observation+(r.i===i?change:0)
      const d=(x-r.left)**2-(x-r.right)**2
      sum+=d
      assert.ok(Math.abs(q.plots[0].lines[0].y[k]-sum)<1e-12)
      assert.ok(Math.abs(q.plots[0].lines[1].y[k]-d)<1e-12)
    }
    assert.equal(q.metrics[3].value,!change?'Tie':sum<0?'A':'B')
  }
})

test('reject invalid perturbations and out-of-window indices',()=>{
  for(const options of [{tieIndex:1474},{tieChange:NaN},{tieChange:.26}])
    assert.throws(()=>run(options),RangeError)
})
