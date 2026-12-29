// A frame, including acquisition and QR training, is rebuilt from each seed.
// Only the LLR scale crosses the frame boundary. No fitted taps are reused.
import { draw,CELLS } from '../validation/paired/experiment.mjs'
import { simulate } from './link.mjs'
import { receiveSequence,bestScale } from './sequence.mjs'
import { reliability } from './trellis.mjs'
import { grayCode } from './symbols.mjs'

export const DESIGN=2*CELLS
export const END=DESIGN+4*CELLS
export const POWERS=Object.freeze([0,.25,.5,.75,1])
const rates=[10.3125,20,26.5625,53.125]

function decode(config) {
  const {data,clock,rx}=simulate(config)
  const {scales,gmi,soft}=receiveSequence(config,data,clock)
  return {scales,gmi,llr:soft.llr,expected:rx.expected}
}

// Decompose the selected policy's GMI delta into correctly and incorrectly
// signed bits. A positive scale preserves every hard decision, including ties.
function lossTrace(test,factor) {
  const {llr,expected}=test
  const loss=m=>Math.max(-m,0)+Math.log1p(Math.exp(-Math.abs(m)))
  let errors=0,rightDelta=0,wrongDelta=0,largestPenalty=0,bit=null
  const cumulative=[]
  for(let i=0;i<llr.length;i++){
    const truth=(grayCode(expected[i>>1])>>(1-(i&1)))&1
    const margin=llr[i]*(1-2*truth)
    const delta=(loss(margin)-loss(margin*factor))/(Math.LN2*expected.length)
    if(Number(llr[i]<0)===truth)rightDelta+=delta
    else {wrongDelta+=delta;errors++}
    if(-delta>largestPenalty){largestPenalty=-delta;bit=i}
    if(i%2)cumulative.push(rightDelta+wrongDelta)
  }
  return {errors,rightDelta,wrongDelta,largestPenalty,bit,cumulative}
}

export function transferTrial(id,power=null) {
  if(!Number.isSafeInteger(id)||id<0||id>=END) throw RangeError('Transfer channel')
  if(power!==null&&!POWERS.includes(power))throw RangeError('Transfer power')
  const source=draw(id,0),target=draw(id,1)
  const fit=decode(source)
  const scale=bestScale(fit.scales,fit.gmi)
  // Decode the second frame only after freezing the first frame's scale.
  const test=decode(target)
  const scores=POWERS.map(power=>{
    const {gmi,brier}=reliability(test.llr,test.expected,scale**power)
    return {gmi,brier}
  })
  return {row:{id,scale,scores},rate:source.rate,seeds:[source.seed,target.seed],
    ...(power===null?{}:{trace:lossTrace(test,scale**power)}),
    scales:[...fit.scales],fitGmi:[...fit.gmi],testGmi:[...test.gmi]}
}

function check(rows,start,end) {
  if(!Array.isArray(rows)||rows.length!==end-start) throw RangeError('Transfer extent')
  rows.forEach(({id,scale,scores},i)=>{
    if(id!==start+i||!Number.isFinite(scale)||scale<=0||!Array.isArray(scores)||
       scores.length!==POWERS.length||!scores.every(({gmi,brier})=>Number.isFinite(gmi)&&gmi<=2&&
       Number.isFinite(brier)&&brier>=0&&brier<=1)) throw RangeError('Transfer data')
  })
}

const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length
export function freezePolicy(design) {
  check(design,0,DESIGN)
  const gmi=POWERS.map((_,i)=>mean(design.map(r=>r.scores[i].gmi)))
  // Powers are ascending. A tie favors less deviation from unit scale.
  const index=gmi.indexOf(Math.max(...gmi))
  return {index,power:POWERS[index],gmi}
}

// The four independent channels per cell carry the paired differences.
// Pool equally weighted cell means, not the individual likelihood bits.
function contrast(rows,a,b) {
  const groups=new Map()
  const deltas=rows.map(({id,scores})=>{
    const delta=scores[a].gmi-scores[b].gmi
    const key=id%CELLS
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(delta)
    return delta
  })
  let variance=0
  for(const xs of groups.values()){
    if(xs.length!==4)throw RangeError('Incomplete transfer cell')
    const center=mean(xs)
    variance+=xs.reduce((sum,x)=>sum+(x-center)**2,0)/(xs.length*(xs.length-1))
  }
  const delta=mean(deltas),se=Math.sqrt(variance)/groups.size
  const half=1.95996398454*se
  const better=deltas.filter(x=>x>0).length,worse=deltas.filter(x=>x<0).length
  return {delta,se,lo:delta-half,hi:delta+half,better,worse,ties:rows.length-better-worse,
    brierDelta:mean(rows.map(r=>r.scores[a].brier-r.scores[b].brier)),
    worst:rows[deltas.indexOf(Math.min(...deltas))].id,best:rows[deltas.indexOf(Math.max(...deltas))].id}
}

export function transferReport(rows) {
  const policy=freezePolicy(rows.slice(0,DESIGN))
  const holdout=rows.slice(DESIGN)
  check(holdout,DESIGN,END)
  const summarize=group=>({
    channels:group.length,baseline:mean(group.map(r=>r.scores[0].gmi)),
    direct:contrast(group,POWERS.length-1,0),chosen:contrast(group,policy.index,0),
    versusDirect:contrast(group,policy.index,POWERS.length-1)
  })
  return {design:DESIGN,policy,all:summarize(holdout),
    byRate:rates.map((rate,i)=>({rate,...summarize(holdout.filter(r=>r.id%4===i))}))}
}
