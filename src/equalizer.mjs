import { series,clamp,dot,norm,regression,total,rms,zeroLimit,wilson,db } from './math.mjs'
import { errorBits,sliced,symbolIndex,grayCode } from './symbols.mjs'
import { stepHardware,createHardwareState } from './hardware.mjs'

export function specification(config,overrides={}) {
  const {ffe,dfe,algorithm,ridge,mu,forgetting}={...config,...overrides}
  const delay=overrides.delay??Math.floor((ffe-1)/2)
  if (![ffe,dfe,delay].every(Number.isSafeInteger)||ffe<1||ffe>31||dfe<0||dfe>16||delay<0||delay>=ffe||
    !['QR','RLS','NLMS'].includes(algorithm)||!(ridge>0)||!(mu>0&&mu<2)||!(forgetting>0&&forgetting<=1))
    throw RangeError('Equalizer specification')
  return {ffe,dfe,delay,algorithm,ridge,mu,forgetting}
}

// Design rows include negated past decisions. A positive DFE coefficient
// therefore cancels a positive postcursor. No payload labels enter the fit.
function designRow(x,y,n,spec,out) {
  for (let k=0;k<spec.ffe;k++) out[k]=x[n+spec.delay-k]
  for (let k=0;k<spec.dfe;k++) out[spec.ffe+k]=-y[n-1-k]
}

function recursive(width,ridge,lambda) {
  const P=Array.from({length:width},(_,i)=>series(width,j=>i===j?1/ridge:0))
  const px=new Float64Array(width)
  return (w,row,error)=>{
    for (let i=0;i<width;i++) px[i]=dot(P[i],row)
    const den=lambda+dot(px,row)
    if (!(den>0)) throw RangeError('RLS lost positive definiteness')
    for (let i=0;i<width;i++) {
      const k=px[i]/den
      w[i]+=k*error
      for (let j=0;j<=i;j++) {
        const value=(P[i][j]-k*px[j])/lambda
        P[i][j]=value
        P[j][i]=value
      }
    }
  }
}

export function trainEqualizer(values,symbols,start,stop,spec) {
  const {ffe,dfe,delay,ridge,algorithm,mu,forgetting}=spec
  const width=ffe+dfe
  const rows=stop-start-delay
  if (start<Math.max(ffe-delay-1,dfe)||stop>values.length||symbols.length<stop||rows<2*width)
    throw RangeError('Training interval or guards')
  const regularization=ridge*rows
  const qr=algorithm==='QR'?regression(width,regularization):null
  const rls=algorithm==='RLS'?recursive(width,regularization,forgetting):null
  const row=new Float64Array(width)
  let w=new Float64Array(width)
  const history=[]
  const stride=Math.ceil(rows/48)
  let power=0,block=0
  for (let i=start;i<stop-delay;i++) {
    designRow(values,symbols,i,spec,row)
    const error=symbols[i]-dot(row,w)
    power+=error**2
    block++
    if (qr) qr.push(row,symbols[i])
    else if (rls) rls(w,row,error)
    else {
      const scale=mu*error/(ridge+dot(row,row))
      for (let j=0;j<width;j++) w[j]+=scale*row[j]
    }
    if (block===stride||i===stop-delay-1) {
      // The block QR fit changes only at a checkpoint. Error is measured
      // with the previous block's frozen coefficients.
      if (qr) w=qr.solve().weights
      history.push({n:i+1-start,error:Math.sqrt(power/block),weights:w.slice()})
      power=0
      block=0
    }
  }
  let mse=0
  for (let i=start;i<stop-delay;i++) {
    designRow(values,symbols,i,spec,row)
    mse+=(symbols[i]-dot(row,w))**2/rows
  }
  if (!Number.isFinite(mse)) throw RangeError('Non-finite fit')
  return {...spec,forward:w.slice(0,ffe),feedback:w.slice(ffe),history,rows,mse,noiseEnhancement:norm(w.slice(0,ffe))}
}

export function forwardSample(values,i,eq) {
  let x=0
  for (let k=0;k<eq.ffe;k++) x+=eq.forward[k]*values[i+eq.delay-k]
  return x
}

export function cancel(x,past,i,eq) {
  for (let k=0;k<eq.dfe;k++) x-=eq.feedback[k]*past[i-1-k]
  return x
}

// Training decisions initialize the feedback shift register. There is no
// reset between payload blocks, and the oracle is a separately named path.
export function detect(values,symbols,start,end,eq,slicer=0,oracle=false) {
  if (start<Math.max(eq.ffe-1-eq.delay,eq.dfe)||end+eq.delay>values.length||end>symbols.length||start>=end)
    throw RangeError('Detection interval or guards')
  const decisions=new Float64Array(end),out=new Float64Array(end-start)
  for (let k=0;k<eq.dfe;k++) decisions[start-1-k]=symbols[start-1-k]
  for (let i=start;i<end;i++) {
    const sample=cancel(forwardSample(values,i,eq),oracle?symbols:decisions,i,eq)
    out[i-start]=sample
    decisions[i]=sliced(sample-slicer)
  }
  return {out,decisions:decisions.slice(start),oracle,eq}
}

export function score(expected,decisions,out=decisions) {
  if (!expected.length||out.length!==expected.length||decisions.length!==expected.length) throw RangeError('Scoring dimensions')
  const bits=errorBits(expected,decisions)
  const bitErrors=total(bits)
  const confusion=Array.from({length:4},()=>new Uint32Array(4))
  const error=new Float64Array(expected.length),bursts=[]
  let wrong=0,streak=0,longest=0
  for (let i=0;i<out.length;i++) {
    const x=expected[i],y=decisions[i]
    if (!Number.isFinite(out[i]) || sliced(x)!==x || sliced(y)!==y) throw RangeError('Signal or symbol')
    confusion[symbolIndex(x)][symbolIndex(y)]++
    error[i]=out[i]-x
    if (x!==y) {
      wrong++
      longest=Math.max(longest,++streak)
    }
    if ((x===y||i===out.length-1) && streak) {
      bursts.push({start:i-streak+Number(x!==y),length:streak})
      streak=0
    }
  }
  const evm=rms(error)/rms(expected)
  return {bits,bitErrors,ber:bitErrors/bits.length,ser:wrong/out.length,wrong,confusion,error,
    evm,snr:-db(evm),bursts,longest,wilson:wilson(bitErrors,bits.length),zeroUpper:bitErrors===0?zeroLimit(bits.length):null}
}

export function receivers(config,data,clock) {
  const {symbols,trainStart,payloadStart:start,end}=data
  const expected=symbols.slice(start,end)
  const {values}=clock
  const fit=changes=>trainEqualizer(values,symbols,trainStart,start,specification(config,changes))
  const linear=fit({dfe:0})
  const equalizer=config.dfe?fit({}):linear
  const raw=values.slice(start,end)
  const evaluate=result=>({...result,...score(expected,result.decisions,result.out)})
  const receive=(eq,oracle=false)=>evaluate(detect(values,symbols,start,end,eq,config.slicer,oracle))
  return {expected,adc:evaluate({out:raw,decisions:raw.map(v=>sliced(v-config.slicer))}),
    linear:receive(linear),dfe:receive(equalizer),genie:receive(equalizer,true)}
}

// Refit to the hardware topology and evaluate the exact finite-word-length
// data path. Track clipping separately from MAC saturation and wrong bits.
export function hardwareReplay(config,data,clock) {
  const {symbols,trainStart,payloadStart,end}=data
  const {values}=clock
  const spec=specification(config,{ffe:4,dfe:2,delay:1,algorithm:'QR'})
  const eq=trainEqualizer(values,symbols,trainStart,payloadStart,spec)
  const reference={out:new Float64Array(config.count),decisions:new Float64Array(config.count)}
  const history=new Float64Array(end)
  const rounded=x=>Math.sign(x)*Math.round(Math.abs(x))
  let limited=0
  function coefficient(v) {
    const q=rounded(v*16384)
    const w=clamp(q,-32768,32767)
    limited+=Number(q!==w)
    return w||0
  }
  const ffeTapsQ14=Array.from(eq.forward,coefficient)
  const dfeTapsQ14=Array.from(eq.feedback,coefficient)
  let state=createHardwareState(),saturations=0
  const decisions=new Float64Array(config.count),out=new Float64Array(config.count)
  const trace=[]
  let tapDifferences=0
  // The hardware has no decision preload. Warm it on the full training
  // preamble, then score its continuous state on the same payload.
  for (let i=trainStart;i<end;i++) {
    let y=0
    for (let k=0;k<eq.ffe;k++) {
      const n=i+eq.delay-k
      if (n>=trainStart+eq.delay) y+=eq.forward[k]*values[n]
    }
    y=cancel(y,history,i,eq)
    history[i]=sliced(y)
    const sampleQ8=clamp(rounded(values[i+1]*256),-32768,32767)
    const frame={rstN:true,inValid:true,outReady:true,sampleQ8,referenceGray:grayCode(symbols[i]),ffeTapsQ14,dfeTapsQ14}
    const step=stepHardware(state,frame)
    state=step.state
    if (i<payloadStart) continue
    const j=i-payloadStart
    reference.out[j]=y
    reference.decisions[j]=history[i]
    const p=step.ports
    decisions[j]=p.levelQ8/256
    out[j]=p.equalizedQ8/256
    saturations+=Number(p.arithmeticSaturated)
    tapDifferences+=Number(decisions[j]!==reference.decisions[j])
    if (j<64) trace.push({j,sampleQ8,referenceGray:frame.referenceGray,result:p})
  }
  const expected=symbols.slice(payloadStart,end)
  return {eq,ffeTapsQ14,dfeTapsQ14,limited,saturations,tapDifferences,trace,
    fixed:{out,decisions,...score(expected,decisions,out)},
    floating:{...reference,...score(expected,reference.decisions,reference.out)}}
}
