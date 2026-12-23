import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTrellis,viterbi,bcjr,reliability,sequenceReceivers } from '../src/trellis.mjs'
import { LEVELS } from '../src/feedback.mjs'
import { grayCode } from '../src/symbols.mjs'
import { total } from '../src/math.mjs'
import { simulate } from '../src/link.mjs'

const close=(x,y,t=1e-11)=>assert.ok(Math.abs(x-y)<t,x+' ≠ '+y)
const taps=[1.1,0.48,-0.24],trellis=buildTrellis(taps)
const sequence=[1.65,2.65,-1.2,0.35],initial=6,variance=0.78
function exhaustive() {
  // Direct convolution and enumeration do not use the state transition table.
  const history=[LEVELS[initial>>2],LEVELS[initial&3]]
  const possibilities=[]
  for (let word=0;word<4**sequence.length;word++) {
    const v=sequence.map((_,i)=>LEVELS[(word>>(2*i))&3])
    const x=history.concat(v)
    const error=sequence.map((y,i)=>y-taps[0]*x[i+2]-taps[1]*x[i+1]-taps[2]*x[i])
    const mse=total(error.map(z=>z*z))
    possibilities.push({v,mse,w:Math.exp(-0.5*mse/variance)})
  }
  const mass=total(possibilities.map(r=>r.w))
  const marginal=sequence.flatMap((_,i)=>LEVELS.map(x=>total(possibilities.filter(r=>r.v[i]===x).map(r=>r.w))/mass))
  return {best:possibilities.sort((a,b)=>a.mse-b.mse)[0],marginal}
}
const direct=exhaustive()
test('trellis states shift newest decision into low bits',()=>{
  assert.equal(trellis.states,16)
  assert.equal(trellis.next[4*initial+3],11)
  close(trellis.output[4*initial+3],3*1.1+0.48+0.24)
})
test('ML sequence path agrees with exhaustive enumeration',()=>{
  const ml=viterbi(sequence,trellis,initial)
  assert.deepEqual([...ml.decisions],direct.best.v)
  close(ml.metric,direct.best.mse)
})
test('log-domain MAP marginals match all 256 paths',()=>{
  const soft=bcjr(sequence,trellis,variance,initial)
  soft.posterior.forEach((p,i)=>close(p,direct.marginal[i]))
})
test('positive LLR supports a Gray zero in each bit position',()=>{
  const soft=bcjr(sequence,trellis,variance,initial)
  for (let i=0;i<sequence.length;i++) {
    for (let k=0;k<2;k++) {
      const p=direct.marginal.slice(4*i,4*i+4).reduce((s,v,j)=>s+v*((grayCode(LEVELS[j])>>k)&1),0)
      close(soft.llr[2*i+1-k],Math.log((1-p)/p),1e-9)
    }
  }
})
test('all-unknown starting memory yields normalized probabilities',()=>{
  const {posterior}=bcjr(sequence,trellis,variance)
  for (let i=0;i<4;i++) close(total(posterior.slice(4*i,4*i+4)),1)
})
test('squared metric does not accumulate a scale factor with length',()=>{
  const s=Array.from({length:256},(_,i)=>LEVELS[i%4]+0.125)
  const ml=viterbi(s,buildTrellis([1,0]))
  close(ml.metric,4)
})
test('tiny variance keeps Gray decisions finite',()=>{
  const soft=bcjr([-3,-1,1,3],buildTrellis([1,0]),1e-9,0)
  assert.deepEqual([...soft.decisions],LEVELS)
  assert.ok(soft.llr.every(Number.isFinite))
})
test('uninformative LLRs give zero generalized information',()=>{
  const r=reliability(Array(8).fill(0),LEVELS)
  close(r.gmi,0)
  close(r.brier,0.25)
})
test('calibration penalizes a confidently incorrect prediction',()=>{
  const llr=[50,50,50,-50,-50,-50,-50,50]
  close(reliability(llr,LEVELS).gmi,2)
  assert.ok(reliability(llr.map(v=>-v),LEVELS).gmi<0)
})
test('state space, metric variance and initial state are validated',()=>{
  assert.throws(()=>buildTrellis([1]))
  assert.throws(()=>buildTrellis([1,2,3,4,5]))
  assert.throws(()=>bcjr(sequence,trellis,0))
  assert.throws(()=>viterbi(sequence,trellis,16))
  assert.throws(()=>viterbi([NaN],trellis))
  assert.throws(()=>reliability([1],[-3]))
})
test('sequence detectors integrate the trained channel-shortening target',()=>{
  const {config,data,clock}=simulate()
  const z=sequenceReceivers(config,data,clock)
  assert.equal(z.ml.bitErrors,7)
  assert.equal(z.soft.bitErrors,7)
  assert.ok(z.soft.gmi>1.9&&z.soft.gmi<2)
  assert.equal(total(z.soft.bins.map(b=>b.n)),2*config.count)
})
