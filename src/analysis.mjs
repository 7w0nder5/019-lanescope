import { clamp,randomStream,series,range,percentile,zeroLimit,wilson } from './math.mjs'
import { trainEqualizer,specification,detect,score } from './equalizer.mjs'
import { modelFromSeed,feedbackChain } from './feedback.mjs'
import { pairLaw } from './reduction.mjs'

export function compareTraining(link) {
  const {config,clock,data}=link
  return ['QR','NLMS','RLS'].map(algorithm=>{
    const eq=trainEqualizer(clock.values,data.symbols,data.trainStart,data.payloadStart,specification(config,{algorithm}))
    const decision=detect(clock.values,data.symbols,data.payloadStart,data.end,eq,config.slicer)
    const metrics=score(link.rx.expected,decision.decisions,decision.out)
    return {algorithm,eq,metrics}
  })
}

// No payload scoring occurs until configureTaps has selected a structure.
// The held-out prefix is scored with decisions fed back, not known symbols.
export function configureTaps(config,values,symbols,start,stop) {
  const split=start+Math.floor((stop-start)*0.70)
  const validationEnd=stop-7
  const rows=[]
  for (const ffe of [3,5,7,9,11,15]) for (const dfe of [0,1,2,4,6]) {
    const spec=specification(config,{ffe,dfe})
    const eq=trainEqualizer(values,symbols,start,split,spec)
    const fit=detect(values,symbols,split,validationEnd,eq,config.slicer)
    const observed=score(symbols.slice(split,validationEnd),fit.decisions,fit.out)
    rows.push({ffe,dfe,error:observed.evm,ber:observed.ber,training:Math.sqrt(eq.mse)})
  }
  const sorted=rows.slice().sort((a,b)=>a.error-b.error||a.ffe+a.dfe-b.ffe-b.dfe)
  return {rows,selected:sorted[0],split,validationEnd}
}

export function tuneReceiver(link) {
  const {config,clock,data,rx}=link
  const {trainStart,payloadStart,end,symbols}=data
  const result=configureTaps(config,clock.values,symbols,trainStart,payloadStart)
  const {ffe,dfe}=result.selected
  const eq=trainEqualizer(clock.values,symbols,trainStart,payloadStart,specification(config,{ffe,dfe}))
  const out=detect(clock.values,symbols,payloadStart,end,eq,config.slicer)
  const metrics=score(rx.expected,out.decisions,out.out)
  return {...result,metrics,eq}
}

export function lagProfile(symbols,residual,size=12) {
  if (symbols.length!==residual.length || !Number.isSafeInteger(size) || size<1 || size*2>=symbols.length)
    throw RangeError('Correlation lag range')
  const lags=range(2*size+1,-size)
  const correlation=lags.map(lag=>{
    let x=0,y=0,xx=0,yy=0,xy=0
    const n=symbols.length-2*size
    for (let i=size;i<symbols.length-size;i++) {
      const a=symbols[i-lag],b=residual[i]
      x+=a
      y+=b
      xy+=a*b
      xx+=a*a
      yy+=b*b
    }
    const scale=Math.sqrt(Math.max(0,n*xx-x*x)*Math.max(0,n*yy-y*y))
    return scale>1e-18?clamp((n*xy-x*y)/scale,-1,1):0
  })
  let index=0
  for (let i=0;i<correlation.length;i++) if (Math.abs(correlation[i])>Math.abs(correlation[index])) index=i
  return {lags,correlation,peak:correlation[index],lag:lags[index]}
}

// Circular moving-block bootstrap. Keep consecutive Gray bits together
// by choosing a start at a symbol boundary. A zero-error sample cannot
// yield an unseen error, so report the binomial upper bound separately.
export function bootstrapErrors(bits,blockSymbols,seed,replicates=1024) {
  if (!bits.length||bits.length%2||!bits.every(x=>x===0||x===1)||
      !Number.isSafeInteger(blockSymbols)||blockSymbols<1||blockSymbols>bits.length/2||
      !Number.isSafeInteger(replicates)||replicates<100||replicates>16384) throw RangeError('Bootstrap dimensions')
  const n=bits.length/2
  const prefix=new Uint32Array(2*n+1)
  for (let i=0;i<2*n;i++) {
    const x=2*(i%n)
    prefix[i+1]=prefix[i]+bits[x]+bits[x+1]
  }
  const k=prefix[n]
  const rng=randomStream(seed,98)
  const draws=series(replicates,()=>{
    let count=0
    for (let i=0;i<n;i+=blockSymbols) {
      const start=Math.floor(rng.uniform()*n),take=Math.min(n-i,blockSymbols)
      count+=prefix[start+take]-prefix[start]
    }
    return count/bits.length
  }).sort()
  return {ber:k/bits.length,k,replicates,blockSymbols,draws,independent:wilson(k,bits.length),
    interval:[percentile(draws,0.025),percentile(draws,0.975)],upper:k?null:zeroLimit(bits.length)}
}

export function chainCase(config) {
  const q=modelFromSeed(config.chainSeed)
  q.sigma*=config.sigmaScale
  return {q,chain:feedbackChain(q)}
}

export function sweepFeedback(q,steps=65) {
  if (!Number.isInteger(steps)||steps<3||steps>401) throw RangeError('Sweep length')
  const factors=range(steps,0,1.6/(steps-1))
  const ber=factors.map(x=>pairLaw(q,x*q.tap).ber)
  const index=ber.indexOf(Math.min(...ber))
  return {factors,ber,index}
}

// Cumulative error count is indexed by the last included symbol.
export function errorTimeline(bits) {
  let count=0
  return series(bits.length/2,i=>(count+=bits[2*i]+bits[2*i+1]))
}
