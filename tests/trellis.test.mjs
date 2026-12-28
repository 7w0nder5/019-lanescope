import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTrellis,viterbi,bcjr,reliability,sequenceReceivers } from '../src/trellis.mjs'
import { LEVELS } from '../src/feedback.mjs'
import { grayCode } from '../src/symbols.mjs'
import { total } from '../src/math.mjs'
import { simulate } from '../src/link.mjs'
import { packedViterbi,receiveSequence,calibrationSplit } from '../src/sequence.mjs'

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
test('two-bit survivors preserve full traceback, ties and metric gaps',()=>{
  for(const memory of [1,2,3]){
    const tr=buildTrellis([1,.35,-.21,.125].slice(0,memory+1))
    for(const start of [0,null,tr.states-1]) for(const y of [
      [0],new Float64Array(7),Float64Array.from({length:509},(_,i)=>4*Math.sin(i*71))]){
      const old=viterbi(y,tr,start),packed=packedViterbi(y,tr,start)
      assert.equal(packed.survivorBytes,y.length*tr.states/4)
      for(const k of ['path','decisions','metric','gap'])assert.deepEqual(packed[k],old[k])
    }
  }
  assert.throws(()=>packedViterbi([],trellis))
  assert.throws(()=>packedViterbi(sequence,trellis,-1))
  assert.throws(()=>packedViterbi(sequence,{...trellis,next:trellis.next.slice().fill(0)}))
})
test('fit uses no suffix labels or backward messages from future samples',()=>{
  const {config,data,clock,rx}=simulate()
  const r=receiveSequence(config,data,clock)
  const split=calibrationSplit(r,rx.expected)
  assert.equal(split.fitEnd+r.eq.delay,split.split)
  const values=clock.values.slice()
  values.fill(0,data.payloadStart+split.split)
  const changedAdc=receiveSequence(config,data,{...clock,values})
  assert.notDeepEqual(changedAdc.input.slice(split.fitEnd,split.split),r.input.slice(split.fitEnd,split.split))
  const guarded=calibrationSplit(changedAdc,rx.expected)
  assert.equal(guarded.scale,split.scale)
  assert.deepEqual(guarded.fitGmi,split.fitGmi)
  const changed=rx.expected.slice()
  for(let i=split.split;i<changed.length;i++)changed[i]=-changed[i]
  const input=r.input.slice()
  input.fill(50,split.split)
  const again=calibrationSplit({...r,input,soft:bcjr(input,r.trellis,r.variance,r.initial)},changed)
  assert.equal(again.scale,split.scale)
  assert.deepEqual(again.fitGmi,split.fitGmi)
  const labels=rx.expected.slice(split.split),suffix=r.soft.llr.slice(2*split.split)
  assert.equal(split.baseline,reliability(suffix,labels).gmi)
  assert.equal(split.calibrated,reliability(suffix,labels,split.scale).gmi)
  assert.deepEqual(r.gmi,sequenceReceivers(config,data,clock).gmi)
  assert.throws(()=>calibrationSplit(r,[]))
})
test('uninformative fit keeps unit scale even if the suffix favors rescaling',()=>{
  const input=Float64Array.of(0,0,1,1,1)
  const r={input,eq:{delay:0},initial:null,variance:1,trellis:buildTrellis([0,0]),
    scales:Float64Array.of(.25,1,2),soft:{llr:new Float64Array(10).fill(1)}}
  const split=calibrationSplit(r,[-3,-3,-3,-3,-3])
  assert.equal(split.scale,1)
  assert.equal(split.split,2)
  assert.equal(split.baseline,split.calibrated)
  assert.ok(split.testGmi[2]>split.calibrated)
})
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
