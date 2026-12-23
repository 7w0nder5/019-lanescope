import test from 'node:test'
import assert from 'node:assert/strict'
import { simulate } from '../src/link.mjs'
import { stateReduction,pairLaw } from '../src/reduction.mjs'
import { feedbackChain,modelFromSeed } from '../src/feedback.mjs'
import { lagProfile,bootstrapErrors,errorTimeline,configureTaps,sweepFeedback } from '../src/analysis.mjs'

test('nonnegative elimination handles periodic and sticky chains',()=>{
  assert.deepEqual([...stateReduction([[0,1],[1,0]])],[0.5,0.5])
  const pi=stateReduction([[1,1e-30],[3e-30,1]])
  assert.ok(Math.abs(pi[0]-.75)<1e-15)
  for(const x of [[],[[0]],[[1],[1]],[[0,1],[0,1]],[[1,0],[0,1]],[[-1,2],[1,0]]])
    assert.throws(()=>stateReduction(x))
})
test('16-level-pair stationary probabilities reproduce reduced 7-state BER when taps match',()=>{
  for(let i=0;i<384;i++) {
    const q=modelFromSeed(19000+i)
    const law=pairLaw(q,q.tap)
    const c=feedbackChain(q)
    assert.ok(law.residual<5e-15)
    assert.ok(Math.abs(law.ber-c.ber)<3e-13)
    assert.ok(Math.abs(pairLaw(q,0).ber-c.raw)<3e-13)
  }
})
test('detuned feedback remains stationary under high gain and low noise',()=>{
  for(let seed=9000;seed<10000;seed++) {
    const q=modelFromSeed(seed)
    q.sigma*=0.5
    const r=pairLaw(q,1.6*q.tap)
    assert.ok(r.residual<1e-13 && r.ber>=0&&r.ber<=1)
  }
  const q=modelFromSeed(11949)
  const r=sweepFeedback(q)
  assert.equal(r.ber[r.index],Math.min(...r.ber))
  assert.ok(Math.abs(r.ber[40]-feedbackChain(q).ber)<1e-13)
  assert.throws(()=>sweepFeedback(q,2))
})
test('block bootstrap preserves two bits per symbol and reports the zero-event bound',()=>{
  const b=[1,0,1,1,0,0,0,1,0,0]
  const a=bootstrapErrors(b,5,42)
  assert.deepEqual(a.interval,[.4,.4])
  assert.equal(a.upper,null)
  assert.deepEqual([...errorTimeline(b)],[1,3,3,4,4])
  assert.deepEqual(bootstrapErrors(b,2,45),bootstrapErrors(b,2,45))
  const zero=bootstrapErrors(Array(1000).fill(0),1,9)
  assert.deepEqual(zero.interval,[0,0])
  assert.ok(Math.abs((1-zero.upper)**1000-0.05)<1e-13)
  for(const invalid of [[],[1],[2,1]]) assert.throws(()=>bootstrapErrors(invalid,1,42))
})
test('correlation recovers the origin and sign of residual ISI',()=>{
  const z=Array.from({length:128},(_,i)=>Math.sin(i*i*0.27))
  const residual=z.map((_,i)=>-(z[i-5]??0))
  const r=lagProfile(z,residual,8)
  assert.equal(r.lag,5)
  assert.ok(Math.abs(r.peak+1)<1e-13)
  assert.throws(()=>lagProfile(z,z,64))
})
test('tap search never consumes post-training ADC samples or payload labels',()=>{
  const {clock,data,config}=simulate()
  const search=()=>configureTaps(config,clock.values,data.symbols,data.trainStart,data.payloadStart)
  const before=search()
  assert.equal(before.rows.length,30)
  data.symbols.fill(1,data.payloadStart)
  clock.values.fill(NaN,data.payloadStart)
  assert.deepEqual(search(),before)
})
