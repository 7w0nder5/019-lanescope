import { sweepChannel,channelPoint } from './channel.mjs'
import { transmission,dbPair } from './mixed.mjs'
import { TAU,series,lin,realImpulse,convolve,norm,range,sample,randomStream,clamp } from './math.mjs'
import { frame,txSymbols } from './symbols.mjs'

export const SPS=16
const WINDOW=128*SPS
const HALF=WINDOW/2
const firstOrder=(x)=>[1/(1+x*x),-x/(1+x*x)]
const times=([a,b],[c,d])=>[a*c-b*d,a*d+b*c]
const scale=([a,b],x)=>[a*x,b*x]

export function board(config) {
  const v=config.velocity*1e6
  const section=(z,fraction)=>({
    kind:'line',
    lengthM:config.length*1e-3*fraction,
    rOhmPerM:0.8,
    lHPerM:z/v,
    cFPerM:1/(v*z),
    gSPerM:1e-7,
    skinOhmPerMPerSqrtHz:config.skin*1e-3,
    lossTangent:config.loss*1e-3
  })
  const elements=[section(config.impedance,config.fault/100)]
  if (config.bond) elements.push({kind:'series',inductanceH:config.bond*1e-9})
  if (config.via) elements.push({kind:'shunt',capacitanceF:config.via*1e-12})
  elements.push(section(config.impedance+config.stepZ,1-config.fault/100))
  return {referenceOhm:50,elements}
}

// All built-in sections are reciprocal. Use S21 in both directions to
// avoid cancellation in AD-BC when attenuation is very large.
export function boardSweep(config,points=1025) {
  const fmax=Math.max(config.rate*1.15e9,18e9)
  const sweep=sweepChannel(board(config),range(points,0,fmax/(points-1)))
  for (const row of sweep.s) row[2]=row[1].slice()
  return sweep
}

export function frontEnd(config,hz) {
  const x=hz/(config.rate*1e9)
  const gain=lin(config.boost)
  const zero=x/config.zero
  const pole=firstOrder(x/config.bandwidth)
  // Lead network (1+s/wz)/(1+s/wp), wp/wz = linear boost.
  const ctle=times([1,zero],firstOrder(zero/gain))
  const gaussian=Math.exp(-0.5*(TAU*hz*config.rise*1e-12/2.5631031310892)**2)
  return {pole,ctle,gaussian,rx:times(pole,ctle)}
}

function shifted(frequency) {
  const x=realImpulse(frequency)
  return series(WINDOW,i=>x[(i+HALF)%WINDOW])
}

function pulse(impulse) {
  let acc=0
  return series(impulse.length,i=>{
    acc+=impulse[i]-(impulse[i-SPS]??0)
    return acc
  })
}

export function linkPulse(config,network=null) {
  const rate=config.rate*1e9
  const model=board(config)
  const dt=1/(rate*SPS)
  const flight=config.length*1e-3/(config.velocity*1e6)
  const measured=network?transmission(network.sweep,rate):null
  const delay=measured?.delay??flight
  const s21=hz=>{
    if (measured) return measured.at(hz)
    const w=TAU*hz*flight
    return times(channelPoint(model,hz).s[1],[Math.cos(w),Math.sin(w)])
  }
  const gainAtNyquist=measured?measured.untapered(rate/2):channelPoint(model,rate/2).s[1]
  const raw=[],filtered=[],noiseIn=[],noiseOut=[],aggressor=[],tx=[]
  const frequency=range(HALF+1,0,1/(dt*WINDOW))
  const minRise=measured?0.5/measured.fmax*1e12:0
  const rise=Math.max(config.rise,minRise)
  const actual={...config,rise}
  for (const hz of frequency) {
    const {gaussian,pole,rx}=frontEnd(actual,hz)
    // Smooth, effectively zero upper tail. Avoid solving very lossy
    // matrices outside the excitation bandwidth.
    const transfer=gaussian>1e-13 ? scale(s21(hz),gaussian):[0,0]
    raw.push(times(transfer,pole))
    filtered.push(times(transfer,rx))
    noiseIn.push(pole)
    noiseOut.push(rx)
    tx.push([gaussian,0])
    const hp=firstOrder(hz/(rate*0.4))
    aggressor.push(times(times(transfer,rx),[1-hp[0],-hp[1]]))
  }
  const impulse=shifted(filtered)
  const rxPulse=pulse(impulse)
  const rawPulse=pulse(shifted(raw))
  const crossPulse=pulse(shifted(aggressor))
  const txPulse=pulse(shifted(tx))
  const n0=shifted(noiseIn),n1=shifted(noiseOut)
  const scale0=norm(n0)
  const noiseGain=norm(n1)/scale0
  const tailLength=8*SPS
  const edgeEnergy=(norm(impulse.slice(0,tailLength))**2+norm(impulse.slice(-tailLength))**2)/(norm(impulse)**2||1)
  if (!(norm(impulse)>1e-8)) throw RangeError('Transmission path below numerical floor')
  return {delay,dt,frequency,rise,minRise,noiseGain,impulse,rxPulse,rawPulse,txPulse,crossPulse,noiseKernel:n1.map(x=>x/scale0),
    frequencyRaw:raw,frequencyRx:filtered,frequencyNoise:noiseOut,il:-dbPair(gainAtNyquist),edgeEnergy,
    offset:HALF+(SPS-1)/2,time:range(WINDOW,-HALF/SPS-(SPS-1)/(2*SPS),1/SPS)}
}

// Sparse convolution. Symbols are spaced SPS samples apart. The bulk
// transit delay has already been removed for display and is reported in s.
export function superpose(symbols,kernel) {
  const out=new Float64Array(symbols.length*SPS+kernel.length)
  for (let n=0;n<symbols.length;n++) {
    const x=symbols[n]
    const offset=n*SPS
    for (let k=0;k<kernel.length;k++) out[offset+k]+=x*kernel[k]
  }
  return out
}

export function timingNoise(config,n,start) {
  const rng=randomStream(config.seed,5)
  const phase=randomStream(config.seed,6).uniform()*TAU
  const jitter=series(n,()=>rng.normal()*config.jitter)
  const periodic=series(n,i=>config.wander*Math.sin(TAU*config.jitterRate*(i-start)*0.001+phase))
  const drift=series(n,i=>(i-start)*config.ppm*1e-6)
  const error=series(n,i=>jitter[i]+periodic[i]+drift[i])
  return {jitter,periodic,drift,error}
}

export function analog(config,network=null,payload=null) {
  const packet=frame(config)
  const {symbols,aggressor,trainStart}=packet
  if (payload!==null) {
    if (payload.length!==config.count||!payload.every(v=>Math.abs(v)===1||Math.abs(v)===3))
      throw RangeError('Encoded PAM4 payload')
    symbols.set(payload,packet.payloadStart)
  }
  const pulse=linkPulse(config,network)
  const tx=txSymbols(symbols,config)
  const clean=superpose(tx,pulse.rxPulse)
  const cross=superpose(aggressor,pulse.crossPulse)
  const rng=randomStream(config.seed,4)
  const white=series(symbols.length*SPS,rng.normal)
  const noise=convolve(white,pulse.noiseKernel)
  const coupling=lin(config.coupling)
  const unitMv=config.height/6
  const shift=config.skew*SPS
  const wave=new Float64Array(clean.length)
  for (let k=0;k<wave.length;k++) {
    wave[k]=clean[k]+coupling*sample(cross,k-shift)+(noise[k]??0)*config.noise/unitMv
  }
  const timing=timingNoise(config,symbols.length,trainStart)
  return {...packet,tx,pulse,unitMv,clean,cross,noise,wave,timing}
}

export function scalarFit(signal,target,start,end) {
  let xx=0,xy=0,yy=0
  for (let i=start;i<end;i++) {
    xx+=signal[i]**2
    xy+=signal[i]*target[i]
    yy+=target[i]**2
  }
  const gain=xy/Math.max(1e-20,xx)
  const mse=Math.max(0,(yy-xy*gain)/(end-start))
  return {gain,mse}
}

// Acquire on an independent training interval. Allow polarity reversal.
// The drift, RJ and SJ are unknown to the receiver and already perturb the
// time at which the sampler observes the analog signal.
export function acquire(data) {
  const {wave,symbols,pulse,timing,trainStart,payloadStart}=data
  const phases=range(4*SPS+1,-2,1/SPS)
  const fits=[]
  const signal=new Float64Array(payloadStart)
  let index=0
  for (const [j,phase] of phases.entries()) {
    for (let i=trainStart;i<payloadStart;i++)
      signal[i]=sample(wave,pulse.offset+(i+phase+timing.error[i])*SPS)
    fits.push(scalarFit(signal,symbols,trainStart,payloadStart))
    if (fits[j].mse<fits[index].mse) index=j
  }
  return {phases,index,phase:phases[index],gain:clamp(fits[index].gain,-100,100),mse:series(fits.length,i=>fits[i].mse)}
}
