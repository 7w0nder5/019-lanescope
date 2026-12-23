import { frontEnd } from './physical.mjs'
import { loopResponse,welch,timingSummary,sampleClock } from './clock.mjs'
import { detect,score } from './equalizer.mjs'
import { sample,TAU,range,rms,db,lin } from './math.mjs'
import { CONTROLS } from './settings.mjs'

export const TIMING_APERTURE_UI=0.5

function finite(x,name) {
  if (!Number.isFinite(x)) throw new RangeError(name+' must be finite')
  return x
}

function integer(x,min,max,name) {
  if (!Number.isSafeInteger(x)||x<min||x>max) throw new RangeError(name)
  return x
}

function validateLink(link) {
  if (!link||typeof link!=='object'||!link.config||!link.data||!link.clock||!link.rx||!link.acquisition)
    throw new TypeError('LaneScope link required')
  const {data,clock}=link
  if (!data.pulse||!data.timing||!data.wave||!clock.adc||!link.rx.dfe?.eq) throw new TypeError('Complete link required')
  if (![data.payloadStart,data.end].every(Number.isSafeInteger)||data.payloadStart<0||data.end<=data.payloadStart)
    throw new RangeError('Payload interval')
  return link
}

function magnitude(pair) {
  return Math.hypot(pair[0],pair[1])
}

export function txFrequencyResponse(config,count=129) {
  if (!config||typeof config!=='object') throw new TypeError('Configuration required')
  integer(count,2,2049,'Frequency count')
  const pre=finite(config.pre,'pre'),post=finite(config.post,'post')
  const main=1-Math.abs(pre)-Math.abs(post)
  const normalizedFrequency=range(count,0,0.5/(count-1))
  const magnitudeResponse=new Float64Array(count)
  const magnitudeDb=new Float64Array(count)
  for (let i=0;i<count;i++) {
    const omega=TAU*normalizedFrequency[i]
    const re=main-pre*Math.cos(omega)-post*Math.cos(omega)
    const im=pre*Math.sin(omega)-post*Math.sin(omega)
    magnitudeResponse[i]=Math.hypot(re,im)
    magnitudeDb[i]=db(magnitudeResponse[i])
  }
  return { normalizedFrequency, magnitude: magnitudeResponse, magnitudeDb, taps: [pre===0?0:-pre,main,post===0?0:-post] }
}

export function frontEndResponse(config,count=161) {
  if (!config||typeof config!=='object') throw new TypeError('Configuration required')
  integer(count,2,2049,'Frequency count')
  const rateHz=finite(config.rate,'rate')*1e9
  if (!(rateHz>0)) throw new RangeError('Symbol rate')
  const frequencyHz=range(count,0,rateHz/(count-1))
  const pole=new Float64Array(count),ctle=new Float64Array(count),combined=new Float64Array(count)
  for (let i=0;i<count;i++) {
    const response=frontEnd(config,frequencyHz[i])
    pole[i]=magnitude(response.pole)
    ctle[i]=magnitude(response.ctle)
    combined[i]=magnitude(response.rx)
  }
  return { frequencyHz,pole,ctle,combined }
}

function sampledComponent(values,positions,gain,start,end,scale=1) {
  const result=new Float64Array(end-start)
  for (let i=start;i<end;i++) result[i-start]=sample(values,positions[i])*gain*scale
  return result
}

export function receiverNoiseBudget(link) {
  validateLink(link)
  const {config,data,clock,acquisition}=link
  const {payloadStart:start,end}=data
  const gain=acquisition.gain
  const clean=sampledComponent(data.clean,clock.position,gain,start,end)
  const crosstalk=sampledComponent(data.cross,clock.position,gain,start,end,lin(config.coupling))
  const inputNoise=sampledComponent(data.noise,clock.position,gain,start,end,config.noise/data.unitMv)
  const quantization=new Float64Array(end-start)
  for (let i=start;i<end;i++) quantization[i-start]=clock.values[i]-clock.unquantized[i]
  return {
    sampleCount:end-start,
    rms:{signal:rms(clean),crosstalk:rms(crosstalk),noise:rms(inputNoise),quantization:rms(quantization)},
    series:{signal:clean,crosstalk,inputNoise,quantization}
  }
}

export function adcDiagnostics(link) {
  validateLink(link)
  const {config,clock}=link
  const occupied=clock.counts.reduce((n,x)=>n+Number(x>0),0)
  let quantizationPower=0,signalPower=0
  const {payloadStart:start,end}=link.data
  for (let i=start;i<end;i++) {
    quantizationPower+=(clock.values[i]-clock.unquantized[i])**2
    signalPower+=clock.unquantized[i]**2
  }
  const quantizationRms=Math.sqrt(quantizationPower/(end-start))
  return {
    bits:config.bits,
    codes:clock.adc.size,
    lsb:clock.adc.lsb,
    occupied,
    clipped:clock.clipped,
    quantizationRms,
    sqnrDb:10*Math.log10(Math.max(1e-30,signalPower)/Math.max(1e-30,quantizationPower)),
    counts:clock.counts.slice()
  }
}

export function timingDiagnostics(link) {
  validateLink(link)
  const {data,clock}=link
  const {payloadStart:start,end}=data
  const slice=x=>x.slice(start,end)
  const error=slice(clock.phaseError)
  return {
    sampleCount:end-start,
    rmsUi:rms(error),
    peakUi:Math.max(...error)-Math.min(...error),
    apertureUi:TIMING_APERTURE_UI,
    summary:timingSummary(data,clock),
    series:{injected:slice(data.timing.error),command:slice(clock.command),residual:error,frequency:slice(clock.frequency),detector:slice(clock.detector)}
  }
}

export function loopTransfer(loop,count=180) {
  integer(count,8,4096,'Loop response count')
  return loopResponse(finite(loop,'loop'),1,count)
}

export function jitterSpectrum(link,size=512) {
  validateLink(link)
  integer(size,8,4096,'Welch window length')
  const {payloadStart:start,end}=link.data
  if ((size&(size-1))!==0||size>end-start) throw new RangeError('Welch window length')
  const injected=welch(link.data.timing.error.slice(start,end),size)
  const residual=welch(link.clock.phaseError.slice(start,end),size)
  return { frequency:injected.frequency, injected:injected.psd, residual:residual.psd, segments:injected.segments }
}

function scoreSinusoid(link,amplitudeUi,cyclesPerKUi) {
  const {config,data,acquisition,rx}=link
  const {symbols,payloadStart:start,end,timing}=data
  const periodic=new Float64Array(symbols.length),error=new Float64Array(symbols.length)
  for (let i=0;i<symbols.length;i++) {
    periodic[i]=amplitudeUi*Math.sin(TAU*cyclesPerKUi*(i-start)/1000)
    error[i]=timing.jitter[i]+timing.drift[i]+periodic[i]
  }
  const scannedData={...data,timing:{...timing,periodic,error}}
  const scannedClock=sampleClock(config,scannedData,acquisition)
  const result=detect(scannedClock.values,symbols,start,end,rx.dfe.eq,config.slicer)
  return score(rx.expected,result.decisions,result.out)
}

export function jitterTolerance(link,options={}) {
  validateLink(link)
  if (!options||typeof options!=='object'||Array.isArray(options)) throw new TypeError('Jitter tolerance options')
  const allowed=['frequencySteps','amplitudeSteps','additionalErrors']
  if (Object.keys(options).some(key=>!allowed.includes(key))) throw new RangeError('Unknown jitter tolerance option')
  const frequencySteps=integer(options.frequencySteps??9,2,25,'Frequency steps')
  const amplitudeSteps=integer(options.amplitudeSteps??11,2,31,'Amplitude steps')
  const additionalErrors=integer(options.additionalErrors??0,0,1000000,'Additional errors')
  const f0=CONTROLS.jitterRate.min,f1=CONTROLS.jitterRate.max,a1=CONTROLS.wander.max
  const frequenciesMilliUi=new Float64Array(frequencySteps)
  const amplitudesUi=range(amplitudeSteps,0,a1/(amplitudeSteps-1))
  for (let i=0;i<frequencySteps;i++) frequenciesMilliUi[i]=f0+(f1-f0)*i/(frequencySteps-1)
  const bitErrors=[],toleranceUi=new Float64Array(frequencySteps),baselineBitErrors=new Uint32Array(frequencySteps)
  const limited=[]
  for (let f=0;f<frequencySteps;f++) {
    const column=new Uint32Array(amplitudeSteps)
    let last=0
    for (let a=0;a<amplitudeSteps;a++) {
      const result=scoreSinusoid(link,amplitudesUi[a],frequenciesMilliUi[f])
      column[a]=result.bitErrors
      if (a===0) baselineBitErrors[f]=result.bitErrors
      if (result.bitErrors<=baselineBitErrors[f]+additionalErrors) last=a
    }
    bitErrors.push(column)
    toleranceUi[f]=amplitudesUi[last]
    limited.push(last===amplitudeSteps-1)
  }
  return { frequenciesMilliUi,amplitudesUi,bitErrors,toleranceUi,baselineBitErrors,additionalErrors,limited,
    convention:'maximum scanned SJ amplitude with bit errors no greater than the zero-SJ baseline plus additionalErrors' }
}
