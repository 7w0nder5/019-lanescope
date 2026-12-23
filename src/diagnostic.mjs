import { board, boardSweep } from './physical.mjs'
import { DEFAULT_LINE_SECTION, sweepChannel } from './channel.mjs'
import { diagnostics } from './mixed.mjs'
import { tdrTrace, invertTdr } from './tdr.mjs'
import { cascadeSParameterSweeps, deembedFixtures, recascadeFixtures, propagateFixtureUncertainty } from './fixture.mjs'

const finite=(value,name)=>{
  if (!Number.isFinite(value)) throw RangeError(name+' must be finite')
  return value
}
const complexError=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const indices=(length,limit=193)=>Array.from({length:Math.min(length,limit)},(_,i)=>Math.round(i*(length-1)/(Math.min(length,limit)-1)))

function validateSweep(sweep) {
  if (!sweep||sweep.ports!==2||sweep.parameter!=='S'||!Number.isFinite(sweep.referenceOhm)||!(sweep.referenceOhm>0)) throw RangeError('Two-port S-parameter sweep required')
  if (!Array.isArray(sweep.frequenciesHz)||!Array.isArray(sweep.s)||sweep.frequenciesHz.length<2||sweep.s.length!==sweep.frequenciesHz.length) throw RangeError('Sweep rows must align')
  for (let i=0;i<sweep.frequenciesHz.length;i++) {
    const f=finite(sweep.frequenciesHz[i],'frequency')
    if (f<0||(i&&f<=sweep.frequenciesHz[i-1])) throw RangeError('Frequencies must increase')
    if (!Array.isArray(sweep.s[i])||sweep.s[i].length!==4||sweep.s[i].some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))) throw RangeError('Finite complex S parameters required')
  }
  return sweep
}

export function channelSweep(link,points=257) {
  if (!link?.config) throw RangeError('Link with config required')
  if (link.network?.sweep) return {sweep:validateSweep(link.network.sweep),source:'measured'}
  if (!Number.isSafeInteger(points)||points<3||points>1025) throw RangeError('Invalid point count')
  return {sweep:boardSweep(link.config,points),source:'simulated'}
}

export function topologyProfile(config) {
  finite(config?.length,'config.length')
  finite(config?.impedance,'config.impedance')
  const model=board(config)
  let distanceM=0
  const rows=[],x=[0],impedanceOhm=[config.impedance]
  for (const element of model.elements) {
    if (element.kind==='line') {
      const startM=distanceM,z=Math.sqrt(element.lHPerM/element.cFPerM)
      distanceM+=element.lengthM
      rows.push({kind:'line',startM,endM:distanceM,value:z})
      x.push(startM,distanceM)
      impedanceOhm.push(z,z)
    } else rows.push({kind:element.kind,startM:distanceM,endM:distanceM,value:element.inductanceH??element.capacitanceF??0})
  }
  return {referenceOhm:model.referenceOhm,lengthM:distanceM,x,impedanceOhm,rows}
}

export function frequencyDiagnostics(link,limit=193) {
  const {sweep,source}=channelSweep(link)
  const d=diagnostics(sweep),take=indices(sweep.s.length,limit)
  const nyquistHz=finite(link.config.rate,'config.rate')*0.5e9
  const nearestIndex=sweep.frequenciesHz.reduce((best,value,index)=>Math.abs(value-nyquistHz)<Math.abs(sweep.frequenciesHz[best]-nyquistHz)?index:best,0)
  return {source,points:sweep.s.length,referenceOhm:sweep.referenceOhm,frequencyHz:take.map(i=>sweep.frequenciesHz[i]),
    s11:take.map(i=>sweep.s[i][0].slice()),s21:take.map(i=>sweep.s[i][1].slice()),s12:take.map(i=>sweep.s[i][2].slice()),s22:take.map(i=>sweep.s[i][3].slice()),
    insertionDb:take.map(i=>d.tx[i]),returnDb:take.map(i=>d.rx[i]),groupDelayS:take.map(i=>d.groupDelay[i]),
    reciprocity:take.map(i=>d.reciprocity[i]),powerGain:take.map(i=>d.singular[i]),nyquistHz,
    nearestFrequencyHz:sweep.frequenciesHz[nearestIndex],groupDelayAtNearestS:d.groupDelay[nearestIndex]}
}

export function pulsePeaks(pulse) {
  const sequence=value=>Array.isArray(value)||ArrayBuffer.isView(value)
  if (!pulse||!sequence(pulse.rxPulse)||!sequence(pulse.rawPulse)||!sequence(pulse.crossPulse)) throw RangeError('Pulse arrays required')
  const peak=values=>{
    if (!values.length||values.some(value=>!Number.isFinite(value))) throw RangeError('Finite pulse array required')
    return Math.max(...values.map(Math.abs))
  }
  return {rx:peak(pulse.rxPulse),raw:peak(pulse.rawPulse),cross:peak(pulse.crossPulse)}
}

function uniformDc(sweep) {
  if (sweep.frequenciesHz.length<3||sweep.frequenciesHz.length>2049||sweep.frequenciesHz[0]!==0) return false
  const step=sweep.frequenciesHz[1]
  return step>0&&sweep.frequenciesHz.every((f,i)=>Math.abs(f-i*step)<=Math.max(1e-6,step*1e-10))
}

export function timeDomainDiagnostics(link,window='hann') {
  if (!['rect','hann','blackman'].includes(window)) throw RangeError('Unknown TDR window')
  const selected=channelSweep(link),usable=uniformDc(selected.sweep)
  const sweep=usable?selected.sweep:boardSweep(link.config,257),source=usable?selected.source:'simulated'
  const velocityMps=finite(link.config.velocity,'config.velocity')*1e6
  const trace=tdrTrace(sweep,{window,riseTimeS:finite(link.config.rise,'config.rise')*1e-12,referenceOhm:sweep.referenceOhm,velocityMps})
  let fault=null
  try { fault=invertTdr(trace,{referenceOhm:sweep.referenceOhm,velocityMps,minTimeS:trace.sampleIntervalS,maxTimeS:2*link.config.length*1e-3/velocityMps*1.35,guardSamples:2}) } catch {}
  const take=indices(trace.timeS.length)
  return {source,window,sampleIntervalS:trace.sampleIntervalS,fault,timeS:take.map(i=>trace.timeS[i]),distanceM:take.map(i=>trace.distanceM[i]),reflection:take.map(i=>trace.reflection[i]),impedanceOhm:take.map(i=>trace.impedanceOhm[i])}
}

export function fixtureClosure(config) {
  const frequenciesHz=Array.from({length:65},(_,i)=>i*250e6),referenceOhm=50
  const line={kind:'line',...DEFAULT_LINE_SECTION,lengthM:0.002}
  const left=sweepChannel({referenceOhm,elements:[line,{kind:'series',resistanceOhm:0.08,inductanceH:0.18e-9,capacitanceF:0}]},frequenciesHz)
  const right=sweepChannel({referenceOhm,elements:[line,{kind:'shunt',conductanceS:2e-6,capacitanceF:0.16e-12,inductanceH:0}]},frequenciesHz)
  const dut=sweepChannel(board(config),frequenciesHz),measured=cascadeSParameterSweeps([left,dut,right]).sweep
  const recovered=deembedFixtures(measured,left,right),recascaded=recascadeFixtures(left,recovered.sweep,right).sweep
  let dutError=0,closureError=0
  for (let i=0;i<dut.s.length;i++) for (let j=0;j<4;j++) {
    dutError=Math.max(dutError,complexError(dut.s[i][j],recovered.sweep.s[i][j]))
    closureError=Math.max(closureError,complexError(measured.s[i][j],recascaded.s[i][j]))
  }
  const repeatCount=8
  const repeats=Array.from({length:repeatCount},(_,repeat)=>{
    const sweep=structuredClone(measured)
    for (let row=0;row<sweep.s.length;row++) for (let item=0;item<4;item++) {
      const scale=2e-6*(1+item*0.2)
      sweep.s[row][item][0]+=scale*Math.sin((repeat+1)*17+(row+1)*13+(item+1)*7)
      sweep.s[row][item][1]+=scale*Math.cos((repeat+1)*19+(row+1)*11+(item+1)*5)
    }
    return sweep
  })
  const uncertainty=propagateFixtureUncertainty(repeats,left,right)
  const uncertaintyS21=uncertainty.statistics.map(row=>Math.hypot(...row[1].standardUncertainty))
  const confidence95S21=uncertainty.statistics.map(row=>Math.hypot(...row[1].confidence95))
  return {source:'simulated',dutError,closureError,summary:recovered.summary,frequencyHz:frequenciesHz,
    measuredS21:measured.s.map(row=>row[1].slice()),recoveredS21:recovered.sweep.s.map(row=>row[1].slice()),
    repeatCount:uncertainty.sampleCount,degreesOfFreedom:uncertainty.degreesOfFreedom,uncertaintyS21,confidence95S21}
}

export function measurementEvidence(evidence) {
  const m=evidence?.measurements,r=evidence?.replays
  if (!m||!r||!Array.isArray(r.paths)) throw RangeError('Measurement evidence required')
  const sources=['board','cable'].map(source=>{
    const record=m[source]
    if (!record||!Array.isArray(record.bandsGHz)||!Array.isArray(record.paths)) throw RangeError('Measurement source '+source)
    return {source,files:record.files,rows:record.rows,bandsGHz:record.bandsGHz.slice(),lossDb:record.paths[0]?.lossDb?.slice()??[],maxComplexError:record.maxComplexError}
  })
  return {skrf:m.skrf,frequencies:m.frequencies,complexValues:m.complexValues,sources,
    paths:r.paths.map(p=>({file:p.file,source:p.source,payloadBits:p.payloadBits,lossDb:p.lossDb,delayNs:p.delayNs,adc:p.adc,dfe:p.dfe,fixed:p.fixed}))}
}
