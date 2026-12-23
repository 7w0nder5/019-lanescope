import { clamp,sample,series,range,TAU,fft,total } from './math.mjs'
import { sliced } from './symbols.mjs'
import { SPS } from './physical.mjs'

export function quantizer(bits,fullScale) {
  if (!Number.isInteger(bits)||bits<2||bits>20||!(fullScale>0)) throw RangeError('ADC range')
  const size=2**bits
  const lsb=2*fullScale/size
  const code=u=>clamp(Math.floor((u+fullScale)/lsb),0,size-1)
  const decode=k=>(k+0.5)*lsb-fullScale
  return {lsb,size,code,decode,convert:u=>decode(code(u))}
}

// Mueller–Müller timing detector. A sample taken late tends to have
// more precursor and less postcursor. Estimate the static asymmetry on
// training data with a frozen clock, then close the PI loop on decisions.
export function sampleClock(config,data,acquisition) {
  const {wave,symbols,trainStart,payloadStart,pulse,timing,end}=data
  const {phase,gain}=acquisition
  const n=symbols.length
  const adc=quantizer(config.bits,config.fullScale)
  const values=new Float64Array(n),unquantized=new Float64Array(n)
  const codes=new Uint16Array(n),counts=new Uint32Array(adc.size)
  const position=new Float64Array(n),command=new Float64Array(n)
  const frequency=new Float64Array(n),detector=new Float64Array(n)
  const phaseError=new Float64Array(n)
  let correction=0,integral=0,reference=0,clipped=0
  const step=config.loop
  const ki=step*step/8
  for (let i=0;i<n;i++) {
    const mode=config.clock==='tracking' && i>=payloadStart
    const base=mode?correction:0
    command[i]=base
    frequency[i]=integral
    phaseError[i]=base+timing.error[i]+config.phase
    position[i]=pulse.offset+SPS*(i+phase+phaseError[i])
    const y=sample(wave,position[i])*gain
    unquantized[i]=y
    const k=adc.code(y)
    codes[i]=k
    values[i]=adc.decode(k)
    if (i>=payloadStart&&i<end) {
      counts[k]++
      if (Math.abs(y)>=config.fullScale) clipped++
    }
    if (i<=trainStart) continue
    const mm=(sliced(values[i-1])*values[i]-sliced(values[i])*values[i-1])/5
    detector[i]=mm
    if (i<payloadStart) {
      reference+=(mm-reference)/(i-trainStart)
    } else if (mode) {
      const e=clamp(mm-reference,-2,2)
      integral=clamp(integral+ki*e,-0.0005,0.0005)
      correction=clamp(correction+integral+step*e,-4,4)
    }
  }
  return {values,unquantized,codes,counts,clipped,position,command,frequency,phaseError,detector,reference,adc}
}

// Small-signal second-order feedback. z^-1 accounts for one UI of delay.
// H is clock tracking magnitude and E the residual magnitude. This linear
// model does not include phase wrapping, saturation or decision errors.
export function loopResponse(loop,detectorGain=1,count=180) {
  if (!(loop>0&&detectorGain>0)) throw RangeError('Loop gain')
  const proportional=loop*detectorGain,integral=loop*loop*detectorGain/8
  const frequency=series(count,i=>10**(-6+5.5*i/(count-1)))
  const tracking=new Float64Array(count),error=new Float64Array(count)
  for (let i=0;i<count;i++) {
    const omega=TAU*frequency[i]
    const c=Math.cos(omega),s=Math.sin(omega)
    // L = (kp + ki / (1-z^-1)) / (z - 1)
    const dc=1-c
    const re=proportional*dc+integral
    const im=proportional*s
    const den=Math.hypot(re-2*dc,im)
    tracking[i]=Math.hypot(re,im)/den
    error[i]=2*dc/den
  }
  return {frequency,tracking,error}
}

// Welch one-sided density. Integral over normalized frequency is power.
// Remove local means, Hann window, half overlap.
export function welch(signal,size=512) {
  if (size<8 || (size&(size-1))!==0 || size>signal.length) throw RangeError('Welch window length')
  const window=series(size,i=>0.5-0.5*Math.cos(TAU*i/size))
  const gain=total(window.map(x=>x*x))
  const psd=new Float64Array(size/2+1)
  let segments=0
  const x=new Float64Array(size),y=new Float64Array(size)
  for (let start=0;start+size<=signal.length;start+=size/2) {
    let center=0
    for (let j=0;j<size;j++) center+=signal[start+j]/size
    for (let j=0;j<size;j++) x[j]=(signal[start+j]-center)*window[j]
    y.fill(0)
    fft(x,y)
    for (let j=0;j<=size/2;j++) psd[j]+=(x[j]*x[j]+y[j]*y[j])*(j===0||j===size/2?1:2)
    segments++
  }
  for (let j=0;j<psd.length;j++) psd[j]/=gain*segments
  return {frequency:range(psd.length,0,1/size),psd,segments}
}

// Lock indicators are diagnostic. A UI excursion does not by itself prove
// a bit insertion or deletion. Report sustained excursions separately.
export function timingSummary(data,clock) {
  const {payloadStart,end}=data
  const error=clock.phaseError.subarray(payloadStart,end)
  let previous=0,excursions=0,outside=0,longest=0,streak=0
  for (const x of error) {
    const turns=Math.round(x)
    if (turns!==previous) excursions+=Math.abs(turns-previous)
    previous=turns
    if (Math.abs(x)>=0.5) {
      outside++
      longest=Math.max(longest,++streak)
    } else streak=0
  }
  return {excursions,outside,longest}
}
