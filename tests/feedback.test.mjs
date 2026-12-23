import assert from 'node:assert/strict'
import test from 'node:test'
import { bitLoss,decide,modelFromSeed,feedbackChain,mismatchedChain,blockRisk,simulateFeedback,rareBursts,tiltedTail } from '../src/feedback.mjs'
import { total,dot } from '../src/math.mjs'
const q=modelFromSeed(11949),chain=feedbackChain(q)
const near=(a,b,eps=1e-12)=>assert.ok(Math.abs(a-b)<eps,[a,b].join(' ≠ '))

test('adjacent PAM4 levels incur one Gray error',()=>{
  for(let x=0;x<3;x++) assert.equal(bitLoss(x,x+1),1)
  assert.equal(bitLoss(0,2),2)
  assert.equal(bitLoss(0,3),1)
})
test('ties move to the higher decision region',()=>{
  assert.deepEqual(q.b.map(v=>decide(v,q.b)),[1,2,3])
})
test('seven-state transfer and stationary mass are normalized',()=>{
  for (const row of chain.transition) {
    near(total(row),1)
    assert.ok(row.every(x=>x>=0))
  }
  near(total(chain.pi),1)
  chain.pi.forEach((v,i)=>near(dot(chain.pi,chain.transition.map(row=>row[i])),v))
})
test('strong postcursor changes the engineering decision',()=>{
  assert.ok(chain.ideal<0.001 && chain.ber>0.001)
  near(chain.ber,0.0011776763322553332)
  near(chain.tail,0.13342221691789047)
})
test('renewal occupancy agrees with stationary symbol error rate',()=>{
  const d=chain.burst*chain.startRate
  near(chain.ser,d/(1+d))
  near(chain.burst,3.999207729515701)
})
test('conditional burst survival decreases from one',()=>{
  near(chain.survival[0],1)
  assert.ok(chain.survival.every((p,i,x)=>p>0&&(i===0||p<=x[i-1])))
})
test('zero tap makes raw, oracle and feedback equivalent',()=>{
  const res=feedbackChain({...q,tap:0})
  near(res.ber,res.raw)
  near(res.ber,res.ideal)
  near(res.burst,1/(1-res.ser))
})
test('zero feedback on a channel with memory gives unequalized BER',()=>{
  near(mismatchedChain(q,0).ber,chain.raw)
})
test('16-state model reduces to seven for matched feedback',()=>{
  for (let i=0;i<100;i++) {
    const model=modelFromSeed(i)
    const a=mismatchedChain(model,model.tap),b=feedbackChain(model)
    near(a.ber,b.ber)
    near(a.ser,b.ser)
  }
})
test('under-cancelling a large postcursor cannot use the signed error reduction',()=>{
  assert.ok(Math.abs(mismatchedChain(q,0.7*q.tap).ber-chain.ber)>0.001)
})
test('block excess retains correlated error bursts',()=>{
  const risk=blockRisk(chain,64,5)
  near(total(risk.pmf),1)
  near(total(risk.iid),1)
  assert.ok(risk.exceed>1e5*risk.independent)
})
test('one symbol with zero budget measures SER',()=>{
  near(blockRisk(chain,1,0).exceed,chain.ser)
  near(blockRisk(chain,1,2).exceed,0)
})
test('mean error count agrees with marginal BER when histogram is not truncated',()=>{
  const risk=blockRisk(chain,16,32)
  near(risk.pmf.reduce((a,p,k)=>a+k*p,0),32*chain.ber)
})
test('Monte Carlo sees propagation under actual previous decisions',()=>{
  const x=simulateFeedback(q,2000000,44)
  near(x.ber,chain.ber,0.00015)
  assert.equal(total(x.counts),x.n)
  assert.equal(x.counts[3]+x.wrong,x.n)
  assert.ok(x.longest>8)
})
test('regenerative estimator measures a rare event in complete cycles',()=>{
  const rare={...q,sigma:0.11}
  const res=rareBursts(rare,8000,7)
  assert.ok(res.ber<1e-12)
  near(res.ber,feedbackChain(rare).ber,5*res.standardError)
  near(res.progress.at(-1).ber,res.ber,1e-25)
})
test('Gaussian importance sampler resolves tails missed by counting',()=>{
  const r=tiltedTail(8,32768,7)
  near(r.tilted,r.exact,5*r.standardError)
  assert.equal(r.plain,0)
})
test('changing the bias and reversing slicers preserves Gray error rate',()=>{
  const reflected={...q,bias:-q.bias,b:q.b.slice().reverse().map(x=>-x)}
  near(feedbackChain(reflected).ber,chain.ber)
})
test('invalid chains and budgets fail early',()=>{
  assert.throws(()=>modelFromSeed(-1))
  assert.throws(()=>feedbackChain({...q,sigma:0}))
  assert.throws(()=>feedbackChain({...q,b:[0,0,1]}))
  assert.throws(()=>feedbackChain(q,7))
  assert.throws(()=>mismatchedChain(q,NaN))
  assert.throws(()=>blockRisk(chain,0,2))
  assert.throws(()=>blockRisk(chain,12,-1))
  assert.throws(()=>simulateFeedback(q,0,1))
  assert.throws(()=>rareBursts(q,-1,7))
})
