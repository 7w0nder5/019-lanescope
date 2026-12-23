import { range,series,sample,clamp,describe,percentile,total,qfunc } from './math.mjs'
import { SPS } from './physical.mjs'
import { LEVELS,bitLoss } from './feedback.mjs'
import { symbolIndex } from './symbols.mjs'
import { detect,score } from './equalizer.mjs'

export const EYE_MIN=-5
export const EYE_MAX=5
const HEIGHT=320
const LSB=(EYE_MAX-EYE_MIN)/HEIGHT

// Centered on the actual recovered sampling instants. Freeze clock commands
// and equalizer coefficients while the secondary sampler scans phase.
export function offsetSamples(link,offset) {
  const {data,clock,acquisition}=link
  if (!Number.isFinite(offset)||Math.abs(offset)>2) throw RangeError('Sampler offset')
  const out=clock.values.slice()
  if (offset===0) return out
  const {adc,position}=clock
  for (let i=data.payloadStart-32;i<data.end+32;i++)
    out[i]=adc.convert(sample(data.wave,position[i]+SPS*offset)*acquisition.gain)
  return out
}

export function examine(link,offset=0,threshold=0) {
  const {data,rx,config}=link
  const values=offsetSamples(link,offset)
  const result=detect(values,data.symbols,data.payloadStart,data.end,rx.dfe.eq,config.slicer+threshold)
  return {...result,...score(rx.expected,result.decisions,result.out)}
}

export function levelsOf(samples,expected) {
  const groups=LEVELS.map(()=>[])
  samples.forEach((v,i)=>groups[symbolIndex(expected[i])].push(v))
  const levels=groups.map(arr=>{
    if (arr.length===0) return null
    arr.sort((a,b)=>a-b)
    return {...describe(arr),low:percentile(arr,0.01),high:percentile(arr,0.99),median:percentile(arr,0.5)}
  })
  const eyes=[0,1,2].map(i=>{
    const a=levels[i],b=levels[i+1]
    if (!a||!b) return null
    const center=(a.high+b.low)/2
    const std=a.std+b.std
    return {gap:b.low-a.high,center,q:(b.mean-a.mean)/Math.max(1e-12,std)}
  })
  // Minimum adjacent spacing divided by the mean spacing.
  const span=levels[3]&&levels[0]?levels[3].mean-levels[0].mean:0
  const spacing=levels.every(Boolean)?[0,1,2].map(i=>levels[i+1].mean-levels[i].mean):[]
  const uniformity=span>0&&spacing.length?3*Math.min(...spacing)/span:null
  const available=eyes.filter(Boolean)
  return {levels,eyes,uniformity,worst:available.length===3?Math.min(...available.map(row=>row.gap)):null}
}

function histogram(values) {
  const bins=new Uint32Array(HEIGHT)
  let outside=0
  for (const value of values) {
    const k=Math.floor((value-EYE_MIN)/LSB)
    if (k<0||k>=HEIGHT) outside++
    else bins[k]++
  }
  return {bins,outside}
}

// One-dimensional empirical error sweep at exact offsets. With the local
// DFE history fixed, all output changes occur at sorted threshold events.
function verticalSlice(out,expected,bias,voltage) {
  const events=[]
  let errors=0
  for (let i=0;i<out.length;i++) {
    const x=symbolIndex(expected[i])
    errors+=bitLoss(x,3)
    for (let k=0;k<3;k++) events.push([out[i]-bias-(2*k-2),bitLoss(x,k)-bitLoss(x,k+1)])
  }
  events.sort((a,b)=>a[0]-b[0])
  let index=0
  return voltage.map(v=>{
    while (index<events.length && events[index][0]<v) errors+=events[index++][1]
    return errors/(2*out.length)
  })
}

export function voltageSweep(link,steps=101) {
  const {rx,config}=link
  const x=range(steps,-1,2/(steps-1))
  const curve=receiver=>verticalSlice(receiver.out,rx.expected,config.slicer,x)
  return {x,adc:curve(rx.adc),linear:curve(rx.linear),dfe:curve(rx.dfe)}
}

// Bin the signed distance to each decision threshold into an ordered
// difference array. Computing all shifts takes O(samples + shifts).
function thresholdMap(out,expected,bias,vertical) {
  const diff=new Int32Array(vertical.length+1)
  const bottom=vertical[0],step=vertical[1]-bottom
  for (let i=0;i<out.length;i++) {
    const x=symbolIndex(expected[i])
    diff[0]+=bitLoss(x,3)
    for (let k=0;k<3;k++) {
      const edge=out[i]-(2*k-2)-bias
      let bin=clamp(Math.floor((edge-bottom)/step)+1,0,vertical.length)
      if (bin>0 && vertical[bin-1]>edge) bin--
      if (bin<vertical.length && vertical[bin]<=edge) bin++
      diff[bin]+=bitLoss(x,k)-bitLoss(x,k+1)
    }
  }
  let count=0
  return series(vertical.length,i=>(count+=diff[i])/(2*out.length))
}

function phaseOutput(link,offset) {
  const {config,data,rx}=link
  const values=offsetSamples(link,offset)
  const s=data.payloadStart,e=data.end
  const linear=detect(values,data.symbols,s,e,rx.linear.eq,config.slicer)
  const dfe=detect(values,data.symbols,s,e,rx.dfe.eq,config.slicer)
  return {adc:values.subarray(s,e),linear:linear.out,dfe:dfe.out}
}

function summarize(slices,phases) {
  const center=(phases.length-1)>>1
  let left=center,right=center
  const open=i=>slices[i].levels.worst!==null && slices[i].levels.worst>0
  if (open(center)) {
    while (left>0&&open(left-1)) left--
    while (right<phases.length-1&&open(right+1)) right++
  }
  const density=slices.map(s=>s.hist.bins)
  const v=range(HEIGHT,EYE_MIN+LSB/2,LSB)
  return {density,v,center:slices[center],width:phases[right]-phases[left],left:phases[left],right:phases[right],
    ber:series(slices.length,i=>slices[i].ber),gap:slices.map(s=>s.levels.worst),
    outside:total(slices.map(s=>s.hist.outside)),map:slices.map(s=>s.map)}
}

export function eyeDiagram(link,steps=65) {
  if (!Number.isInteger(steps)||steps<9||steps>257||steps%2===0) throw RangeError('Odd phase count required')
  const {config,rx}=link
  const phases=range(steps,-0.5,1/(steps-1))
  const voltage=range(65,-1,1/32)
  const rows={adc:[],linear:[],dfe:[]}
  for (const offset of phases) {
    const outputs=phaseOutput(link,offset)
    for (const key of Object.keys(rows)) {
      const x=outputs[key]
      const map=thresholdMap(x,rx.expected,config.slicer,voltage)
      rows[key].push({hist:histogram(x),levels:levelsOf(x,rx.expected),map,ber:map[32]})
    }
  }
  return {phases,voltage,adc:summarize(rows.adc,phases),linear:summarize(rows.linear,phases),dfe:summarize(rows.dfe,phases)}
}

// Interpolate the equalized samples between UI centers only for the trace
// overlay. Decisions at the selected phase are taken from the real chain.
export function eyeTraces(link,count=96) {
  const xs=range(4*SPS+1,-1,1/(2*SPS))
  const {data,clock,rx,acquisition}=link
  const rows=[]
  const eq=rx.dfe.eq
  for (let j=0;j<Math.min(count,rx.expected.length-4);j++) {
    const n=2+Math.floor(j*(rx.expected.length-4)/count)
    const input=offset=>{
      const ui=Math.floor(offset+0.5)
      const pos=clock.position[data.payloadStart+n+ui]+(offset-ui)*SPS
      return sample(data.wave,pos)*acquisition.gain
    }
    const equalized=offset=>{
      let y=0
      for (let k=0;k<eq.ffe;k++) y+=eq.forward[k]*clock.adc.convert(input(offset+eq.delay-k))
      for (let k=0;k<eq.dfe;k++) {
        const index=n+Math.floor(offset+0.5)-k-1
        y-=eq.feedback[k]*(index>=0?rx.dfe.decisions[index]:data.symbols[data.payloadStart+index])
      }
      return y
    }
    rows.push({index:n,adc:xs.map(input),dfe:xs.map(equalized)})
  }
  return {xs,rows}
}

// A fixed diamond around each nominal threshold. Counts include every
// phase sample, not unique symbols or standards-compliance events.
export function maskHits(eye,channel,halfWidth,halfHeight,bias=0) {
  if (!(halfWidth>0&&halfWidth<=0.5&&halfHeight>0&&halfHeight<=1)) throw RangeError('Mask dimensions')
  const {v,density}=eye[channel]
  const counts=[0,0,0]
  for (let i=0;i<density.length;i++) {
    const x=Math.abs(eye.phases[i])/halfWidth
    if (x>1) continue
    for (let j=0;j<v.length;j++) {
      if (density[i][j]===0) continue
      for (let k=0;k<3;k++)
        if (x+Math.abs(v[j]-bias-2*k+2)/halfHeight<=1) counts[k]+=density[i][j]
    }
  }
  return {counts,total:total(counts)}
}

export function gaussianEstimate(samples,expected,bias=0) {
  const {levels}=levelsOf(samples,expected)
  const transition=[]
  let ber=0
  for (let x=0;x<4;x++) {
    const row=new Float64Array(4)
    const l=levels[x]
    if (l) {
      if (l.std===0) row[symbolIndex(l.mean-bias)]=1
      else {
        const edges=[-Infinity,bias-2,bias,bias+2,Infinity].map(v=>(v-l.mean)/l.std)
        for (let y=0;y<4;y++) {
          const a=edges[y],b=edges[y+1]
          row[y]=a<0?qfunc(-b)-qfunc(-a):qfunc(a)-qfunc(b)
        }
      }
      for (let y=0;y<4;y++) ber+=row[y]*bitLoss(x,y)*l.n/(2*expected.length)
    }
    transition.push(row)
  }
  return {ber,transition,levels}
}
