import { LEVELS } from './feedback.mjs'
import { series,total } from './math.mjs'
import { symbolIndex,grayCode } from './symbols.mjs'
import { specification,trainEqualizer,forwardSample,score } from './equalizer.mjs'

function logAdd(a,b) {
  if (a===-Infinity) return b
  if (b===-Infinity) return a
  return Math.max(a,b)+Math.log1p(Math.exp(-Math.abs(a-b)))
}

function normalize(x) {
  let peak=-Infinity
  for (let i=0;i<x.length;i++) peak=Math.max(peak,x[i])
  if (!Number.isFinite(peak)) throw RangeError('Trellis path metric')
  for (let i=0;i<x.length;i++) x[i]-=peak
  return peak
}

// States hold m past PAM4 symbols. The most recent index occupies the
// lowest two bits. The first tap multiplies the new symbol.
export function buildTrellis(taps) {
  if (!taps || taps.length<2 || taps.length>4 || !taps.every(Number.isFinite)) throw RangeError('Trellis taps')
  const memory=taps.length-1
  const states=4**memory
  const next=new Uint8Array(4*states)
  const output=new Float64Array(4*states)
  for (let s=0;s<states;s++) {
    let isi=0
    for (let i=0;i<memory;i++) isi+=taps[i+1]*LEVELS[(s>>(2*i))&3]
    for (let i=0;i<4;i++) {
      const edge=s*4+i
      next[edge]=edge&(states-1)
      output[edge]=isi+taps[0]*LEVELS[i]
    }
  }
  return {memory,states,next,output}
}

function startMetrics(states,initial) {
  if (initial===null) return new Float64Array(states)
  if (!Number.isSafeInteger(initial)||initial<0||initial>=states) throw RangeError('Initial state')
  const alpha=new Float64Array(states).fill(-Infinity)
  alpha[initial]=0
  return alpha
}

function limits(input,states) {
  if (!input.length || input.length*states>4194304 || !input.every(Number.isFinite)) throw RangeError('Sequence extent')
}

export function viterbi(input,trellis,initial=null) {
  const {states,next,output}=trellis
  limits(input,states)
  const survivor=new Uint8Array(states*input.length)
  const path=new Uint8Array(input.length),gap=new Float64Array(input.length)
  let cost=startMetrics(states,initial),update=new Float64Array(states),metric=0
  for (let i=0;i<input.length;i++) {
    update.fill(-Infinity)
    const v=input[i]
    for (let edge=0;edge<output.length;edge++) {
      const from=edge>>2,to=next[edge]
      const x=cost[from]-(v-output[edge])**2
      if (x>update[to]) {
        update[to]=x
        survivor[i*states+to]=from
      }
    }
    metric-=normalize(update)
    let second=-Infinity,found=false
    for (const x of update) {
      if (!found && x===0) found=true
      else second=Math.max(second,x)
    }
    gap[i]=-second
    const swap=cost
    cost=update
    update=swap
  }
  let s=cost.indexOf(0)
  for (let i=input.length-1;i>=0;i--) {
    path[i]=s
    s=survivor[i*states+s]
  }
  return {decisions:series(input.length,i=>LEVELS[path[i]&3]),metric,path,gap}
}

// Log-domain forward/backward recursions with uniform symbol priors and
// a free terminal state. Positive LLR supports Gray bit 0.
export function bcjr(input,trellis,variance,initial=null) {
  if (!(variance>0&&Number.isFinite(variance))) throw RangeError('Trellis variance')
  const {states,next,output}=trellis
  limits(input,states)
  const n=input.length
  const alpha=new Float64Array(states*(n+1))
  alpha.set(startMetrics(states,initial))
  const beta=new Float64Array(states)
  const work=new Float64Array(states)
  const scale=-0.5/variance
  for (let i=0;i<n;i++) {
    const v=input[i]
    work.fill(-Infinity)
    for (let edge=0;edge<output.length;edge++) {
      const t=next[edge]
      const y=alpha[i*states+(edge>>2)]+scale*(v-output[edge])**2
      work[t]=logAdd(work[t],y)
    }
    normalize(work)
    alpha.set(work,(i+1)*states)
  }
  const llr=new Float64Array(2*n),posterior=new Float64Array(4*n)
  const decisions=new Float64Array(n),symbolMAP=new Float64Array(n)
  const p=new Float64Array(4)
  for (let i=n-1;i>=0;i--) {
    const v=input[i]
    work.fill(-Infinity)
    p.fill(-Infinity)
    for (let edge=0;edge<output.length;edge++) {
      const s=edge>>2
      const y=beta[next[edge]]+scale*(v-output[edge])**2
      work[s]=logAdd(work[s],y)
      p[edge&3]=logAdd(p[edge&3],y+alpha[i*states+s])
    }
    normalize(work)
    beta.set(work)
    const hi=logAdd(p[0],p[1])-logAdd(p[2],p[3])
    const lo=logAdd(p[0],p[3])-logAdd(p[1],p[2])
    llr[2*i]=hi
    llr[2*i+1]=lo
    decisions[i]=[-3,-1,3,1][2*Number(hi<0)+Number(lo<0)]
    normalize(p)
    symbolMAP[i]=LEVELS[p.indexOf(0)]
    const sum=total(p.map(Math.exp))
    for (let x=0;x<4;x++) posterior[4*i+x]=Math.exp(p[x])/sum
  }
  return {llr,decisions,symbolMAP,posterior}
}

export function reliability(llr,expected,scale=1) {
  if (llr.length!==2*expected.length || !llr.length || !(scale>0)) throw RangeError('LLR dimensions')
  const bins=Array.from({length:16},()=>({n:0,wrong:0,predicted:0}))
  let loss=0,brier=0
  for (let i=0;i<llr.length;i++) {
    const y=(grayCode(expected[i>>1])>>(1-(i&1)))&1
    const x=llr[i]*scale
    const margin=x*(1-2*y)
    loss+=(Math.max(-margin,0)+Math.log1p(Math.exp(-Math.abs(margin))))/Math.LN2
    const p=1/(1+Math.exp(Math.abs(x)))
    const wrong=Number(Number(x<0)!==y)
    const bucket=bins[Math.min(15,Math.floor(Math.abs(x)))]
    bucket.n++
    bucket.wrong+=wrong
    bucket.predicted+=p
    brier+=(wrong-p)**2
  }
  return {bins,gmi:2*(1-loss/llr.length),brier:brier/llr.length}
}

// Channel shortening by a joint linear predictor. Residuals are modeled
// as white Gaussian noise for detection. Metrics remain empirical when
// the underlying analog channel violates this assumption.
export function sequenceReceivers(config,data,clock,memory=2) {
  const {trainStart,payloadStart:start,end,symbols}=data
  const {values}=clock
  const eq=trainEqualizer(values,symbols,trainStart,start,specification(config,{dfe:memory,algorithm:'QR'}))
  const input=series(end-start,i=>forwardSample(values,i+start,eq))
  const trellis=buildTrellis([1,...eq.feedback])
  const expected=symbols.slice(start,end)
  let initial=0
  for (let i=0;i<memory;i++) initial+=symbolIndex(symbols[start-1-i])<<(2*i)
  const ml=viterbi(input,trellis,initial)
  const soft=bcjr(input,trellis,Math.max(eq.mse,1e-6),initial)
  const metrics=reliability(soft.llr,expected)
  const scales=series(32,i=>2**(i/6-3))
  const gmi=scales.map(x=>reliability(soft.llr,expected,x).gmi)
  return {eq,input,trellis,initial,scales,gmi,ml:{...ml,...score(expected,ml.decisions)},
    soft:{...soft,...metrics,...score(expected,soft.decisions)}}
}
