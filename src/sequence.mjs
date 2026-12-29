// Interactive receiver. The original detector remains the independent replay
// path for the archived paired-channel experiment in validation/paired.
import { buildTrellis,bcjr,reliability } from './trellis.mjs'
import { trainEqualizer,specification,forwardSample,score } from './equalizer.mjs'
import { LEVELS } from './feedback.mjs'
import { symbolIndex,grayCode } from './symbols.mjs'
import { series } from './math.mjs'

// For destination t, all four predecessors have low digits t >> 2.
// Only the oldest PAM4 digit is lost. Store four winning digits per byte.
export function packedViterbi(input,trellis,initial=null) {
  const {states,output,next}=trellis
  if (![4,16,64].includes(states)||output.length!==4*states||next.length!==4*states||
      !next.every((to,e)=>to===(e&(states-1)))) throw RangeError('PAM4 shift trellis')
  if (!input.length||input.length*states>4194304||!input.every(Number.isFinite)) throw RangeError('Sequence extent')
  const stride=states>>2
  const survivor=new Uint8Array(input.length*stride)
  const path=new Uint8Array(input.length),gap=new Float64Array(input.length)
  let cost=new Float64Array(states),update=new Float64Array(states),metric=0
  if (initial!==null) {
    if (!Number.isSafeInteger(initial)||initial<0||initial>=states) throw RangeError('Initial state')
    cost.fill(-Infinity)
    cost[initial]=0
  }
  for(let i=0;i<input.length;i++){
    const y=input[i]
    let first=-Infinity,second=-Infinity
    for(let t=0;t<states;t++){
      let best=-Infinity,winner=0
      for(let digit=0;digit<4;digit++){
        const e=t+digit*states
        const x=cost[e>>2]-(y-output[e])**2
        // Strict comparison preserves the reference's lowest-state tie break.
        if(x>best){best=x;winner=digit}
      }
      update[t]=best
      survivor[i*stride+(t>>2)]|=winner<<(2*(t&3))
      if(best>first){second=first;first=best}
      else if(best>second)second=best
    }
    if(!Number.isFinite(first)) throw RangeError('Trellis path metric')
    for(let t=0;t<states;t++)update[t]-=first
    gap[i]=-(second-first)
    metric-=first
    const swap=cost
    cost=update
    update=swap
  }
  let state=cost.indexOf(0)
  for(let i=input.length-1;i>=0;i--){
    path[i]=state
    const digit=(survivor[i*stride+(state>>2)]>>(2*(state&3)))&3
    state=(state>>2)+stride*digit
  }
  return {path,gap,metric,decisions:series(input.length,i=>LEVELS[path[i]&3]),survivorBytes:survivor.byteLength}
}

// Compute Gray labels once. No Brier score, histogram or posterior allocation
// inside the 32-point sweep. Preserve summation order for replay comparisons.
function margins(llr,symbols) {
  if(!symbols.length||llr.length!==2*symbols.length) throw RangeError('LLR dimensions')
  const out=new Float64Array(llr.length)
  for(let i=0;i<symbols.length;i++) {
    const code=grayCode(symbols[i])
    out[2*i]=llr[2*i]*(1-2*(code>>1))
    out[2*i+1]=llr[2*i+1]*(1-2*(code&1))
  }
  return out
}
function information(signed,scale) {
  let loss=0
  for(let i=0;i<signed.length;i++){
    const m=signed[i]*scale
    loss+=(Math.max(-m,0)+Math.log1p(Math.exp(-Math.abs(m))))/Math.LN2
  }
  return 2*(1-loss/signed.length)
}
export function receiveSequence(config,data,clock,memory=2) {
  if(!Number.isInteger(memory)||memory<1||memory>3)throw RangeError('Channel memory')
  const {trainStart,payloadStart:start,end,symbols}=data
  const {values}=clock
  const eq=trainEqualizer(values,symbols,trainStart,start,specification(config,{dfe:memory,algorithm:'QR'}))
  const input=series(end-start,i=>forwardSample(values,i+start,eq))
  const trellis=buildTrellis([1,...eq.feedback])
  const expected=symbols.slice(start,end)
  let initial=0
  for(let i=0;i<memory;i++)initial+=symbolIndex(symbols[start-1-i])<<(2*i)
  const ml=packedViterbi(input,trellis,initial)
  const variance=Math.max(eq.mse,1e-6)
  const soft=bcjr(input,trellis,variance,initial)
  const scales=series(32,i=>2**(i/6-3))
  let full
  return {eq,input,trellis,initial,scales,variance,
    get gmi(){
      if(!full){
        const signed=margins(soft.llr,expected)
        full=scales.map(scale=>information(signed,scale))
      }
      return full
    },
    ml:{...ml,...score(expected,ml.decisions)},
    soft:{...soft,...reliability(soft.llr,expected),...score(expected,soft.decisions)}}
}

// Resolve exact grid ties toward the unscaled detector.
export function bestScale(scales,fitGmi) {
  if(!scales.length||scales.length!==fitGmi.length||!fitGmi.every(Number.isFinite)||
     !scales.every(s=>s>0&&Number.isFinite(s))) throw RangeError('Calibration grid')
  let best=0
  for(let i=1;i<scales.length;i++){
    if(fitGmi[i]>fitGmi[best] || (fitGmi[i]===fitGmi[best] &&
       Math.abs(Math.log2(scales[i]))<Math.abs(Math.log2(scales[best])))) best=i
  }
  return scales[best]
}

// A backward recursion on the whole frame would leak later observations
// into scale selection. Also drop FFE outputs that read past the split.
export function calibrationSplit(receiver,expected) {
  const {input,trellis,variance,initial,soft,scales}=receiver
  const split=Math.floor(input.length/2)
  const guard=receiver.eq.delay
  if(!Number.isSafeInteger(guard)||guard<0||split<=guard||expected.length!==input.length)
    throw RangeError('Calibration interval')
  const fitEnd=split-guard
  const prefix=bcjr(input.subarray(0,fitEnd),trellis,variance,initial)
  const fit=margins(prefix.llr,expected.slice(0,fitEnd))
  const fitGmi=scales.map(scale=>information(fit,scale))
  const scale=bestScale(scales,fitGmi)
  const holdout=margins(soft.llr.subarray(split*2),expected.slice(split))
  const testGmi=scales.map(s=>information(holdout,s))
  return {split,fitEnd,guard,scale,fitGmi,testGmi,baseline:information(holdout,1),calibrated:testGmi[scales.indexOf(scale)]}
}
