import test from 'node:test'
import assert from 'node:assert/strict'
import { simulate,retime } from '../src/link.mjs'
import { trainEqualizer,specification,detect,score,hardwareReplay } from '../src/equalizer.mjs'
import { DEFAULTS } from '../src/settings.mjs'
import { series,total } from '../src/math.mjs'
import { generateSymbols,sliced } from '../src/symbols.mjs'
import { eyeDiagram,examine,offsetSamples,levelsOf,voltageSweep,eyeTraces,maskHits,gaussianEstimate } from '../src/eye.mjs'

const near=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<tol,a+' ≠ '+b)
const link=simulate()
const {config,clock,data,rx}=link
test('payload labels cannot enter fitting or real feedback',()=>{
  const unknown=data.symbols.slice()
  unknown.fill(0,data.payloadStart)
  const eq=trainEqualizer(clock.values,unknown,data.trainStart,data.payloadStart,specification(config))
  assert.deepEqual(eq.forward,rx.dfe.eq.forward)
  const result=detect(clock.values,unknown,data.payloadStart,data.end,eq)
  assert.ok(result.decisions.every((v,i)=>v===rx.dfe.decisions[i]))
})
test('training excludes forward look-ahead at boundary',()=>{
  const values=clock.values.slice()
  values.fill(NaN,data.payloadStart)
  const eq=trainEqualizer(values,data.symbols,data.trainStart,data.payloadStart,specification(config))
  assert.equal(eq.rows,config.training-eq.delay)
  assert.equal(eq.mse,rx.dfe.eq.mse)
})
test('real and oracle histories diverge after a wrong symbol',()=>{
  const first=rx.dfe.bursts[0].start
  assert.ok(rx.dfe.out.slice(0,first+1).every((v,i)=>v===rx.genie.out[i]))
  assert.notEqual(rx.dfe.out[first+1],rx.genie.out[first+1])
})
test('default physical bit counts match every named path',()=>{
  assert.deepEqual([rx.adc,rx.linear,rx.dfe,rx.genie].map(x=>x.bitErrors),[1405,33,11,7])
})
test('unregularized limit recovers a known postcursor',()=>{
  const symbols=generateSymbols('IID',1536,123)
  const observed=series(1536,i=>symbols[i]+0.43*(symbols[i-1]??0))
  const eq=trainEqualizer(observed,symbols,8,1024,specification(DEFAULTS,{ffe:1,dfe:1,ridge:1e-9}))
  near(eq.forward[0],1,1e-8)
  near(eq.feedback[0],0.43,1e-8)
  assert.ok(detect(observed,symbols,1024,1536,eq).decisions.every((v,i)=>v===symbols[1024+i]))
})
test('RLS with no forgetting reproduces batch ridge fit',()=>{
  const other=retime(link,{algorithm:'RLS',forgetting:1})
  other.rx.dfe.eq.forward.forEach((x,i)=>near(x,rx.dfe.eq.forward[i]))
  other.rx.dfe.eq.feedback.forEach((x,i)=>near(x,rx.dfe.eq.feedback[i]))
})
test('normalized LMS improves training residual with repeated updates',()=>{
  const other=retime(link,{algorithm:'NLMS'})
  assert.ok(other.rx.dfe.eq.history.length>=40)
  assert.ok(other.rx.dfe.eq.mse<1)
  assert.ok(other.rx.dfe.evm<other.rx.adc.evm)
})
test('zero feedback has no oracle advantage',()=>{
  const r=retime(link,{dfe:0}).rx
  assert.equal(r.linear.ber,r.dfe.ber)
  assert.equal(r.dfe.evm,r.genie.evm)
})
test('receiver rejects state overflow and insufficient guard lengths',()=>{
  assert.throws(()=>specification(config,{ffe:0}))
  assert.throws(()=>specification(config,{delay:config.ffe}))
  assert.throws(()=>specification(config,{mu:2}))
  assert.throws(()=>trainEqualizer(clock.values,data.symbols,0,1,specification(config)))
  assert.throws(()=>detect(clock.values,data.symbols,0,1,rx.dfe.eq))
})
test('reported burst lengths include an error on the last symbol',()=>{
  const result=score([-3,-3,-3,-3,-3],[-1,-3,3,3,-1])
  assert.deepEqual(result.bursts,[{start:0,length:1},{start:2,length:3}])
  assert.equal(result.longest,3)
  assert.equal(result.wrong,4)
  assert.equal(result.bitErrors,4)
})
test('symbol confusion conserves observations',()=>{
  assert.equal(total(rx.dfe.confusion.map(total)),config.count)
  assert.equal(total(rx.dfe.bursts.map(x=>x.length)),rx.dfe.wrong)
  assert.equal(rx.dfe.ber,rx.dfe.bitErrors/(2*config.count))
})
test('zero errors exposes the one-sided limit',()=>{
  const r=score([-1,1],[-1,1])
  near(r.zeroUpper,1-0.05**0.25)
  assert.throws(()=>score([1],[2]))
  assert.throws(()=>score([1],[-1],[NaN]))
})
test('fixed-point replay shares topology with its floating reference',()=>{
  const r=hardwareReplay(config,data,clock)
  assert.equal(r.eq.ffe,4)
  assert.equal(r.eq.dfe,2)
  assert.equal(r.trace.length,64)
  assert.equal(r.trace[0].result.acceptedCount,config.training+1)
  assert.ok(r.fixed.decisions.every(x=>x===sliced(x)))
  assert.ok(r.fixed.out.every(x=>Number.isInteger(x*256)))
  assert.equal(r.tapDifferences,r.fixed.decisions.filter((x,i)=>x!==r.floating.decisions[i]).length)
})
test('eye center exactly reproduces active receiver and bit count',()=>{
  const off=offsetSamples(link,0)
  assert.ok(off.every((x,i)=>x===clock.values[i]))
  assert.equal(examine(link).bitErrors,rx.dfe.bitErrors)
  assert.throws(()=>offsetSamples(link,3))
})
const eye=eyeDiagram(link,33)
test('binned eye count plus offscreen points accounts for every sample',()=>{
  for (const d of [eye.adc,eye.linear,eye.dfe]) {
    assert.equal(total(d.density.map(total))+d.outside,33*config.count)
    assert.ok(d.width>=0&&d.width<=1)
    assert.ok(d.map.every(x=>x.every(p=>p>=0&&p<=1)))
  }
})
test('bathtub endpoints rerun the actual feedback loop',()=>{
  for (const [i,p] of eye.phases.entries()) if (i%8===0)
    assert.equal(examine(link,p).ber,eye.dfe.ber[i])
  assert.throws(()=>eyeDiagram(link,16))
})
test('fixed-history threshold CDF and direct bit loss agree',()=>{
  const sweep=voltageSweep(link,65)
  for (const key of ['adc','linear','dfe']) {
    const r=rx[key]
    sweep.x.forEach((v,i)=>{
      const measured=score(rx.expected,r.out.map(y=>sliced(y-v)))
      near(sweep[key][i],measured.ber)
      near(eye[key].map[16][i],measured.ber)
    })
  }
})
test('missing conditional levels do not masquerade as open eyes',()=>{
  const levels=levelsOf([-3,3],[-3,3])
  assert.equal(levels.worst,null)
  assert.equal(levels.uniformity,null)
  assert.equal(levels.eyes[0],null)
})
test('mask count is monotonic with diamond size',()=>{
  assert.ok(maskHits(eye,'dfe',0.15,0.5).total>=maskHits(eye,'dfe',0.08,0.25).total)
  assert.throws(()=>maskHits(eye,'dfe',1,0.1))
})
test('trace midpoint includes quantization and actual feedback decisions',()=>{
  const {rows,xs}=eyeTraces(link)
  for (const row of rows) near(row.dfe[xs.length>>1],rx.dfe.out[row.index],1e-12)
})
test('class-conditioned Gaussian fit preserves probability',()=>{
  const model=gaussianEstimate(rx.dfe.out,rx.expected)
  for (const p of model.transition) near(total(p),1)
  assert.ok(model.ber>0&&model.ber<0.1)
  near(gaussianEstimate(rx.expected,rx.expected).ber,0)
})
