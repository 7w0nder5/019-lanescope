import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { simulate } from '../src/link.mjs'
import { boardSweep } from '../src/physical.mjs'
import { topologyProfile,frequencyDiagnostics,pulsePeaks,timeDomainDiagnostics,fixtureClosure,measurementEvidence } from '../src/diagnostic.mjs'
import { channels } from '../web/channels.mjs'
import { fmt } from '../web/charts.mjs'

const ids=['topology','response','smith','pulse','tdr','locate','fixture','measured','coupling']
const load=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'))
const evidence={measurements:await load('../validation/measurements/results.json'),replays:await load('../validation/measurements/replays.json')}
const link=simulate({count:2048,training:256})
const context=(id,language='en',target=link)=>{
  const cache=new Map()
  return {id,t:(zh,en)=>language==='zh'?zh:en,options:{},link:target,evidence,memo:(key,fn)=>{
    if (!cache.has(key)) cache.set(key,fn())
    return cache.get(key)
  }}
}

test('nine channel pages return complete synchronous cloneable screens',()=>{
  for (const id of ids) {
    const ctx=context(id),before=structuredClone({options:ctx.options,config:ctx.link.config,evidence:ctx.evidence})
    const view=channels(ctx)
    assert.equal(view instanceof Promise,false,id)
    assert.equal(view.metrics.length,4,id)
    assert.ok(view.plots.length>=1&&view.plots.length<=3,id)
    assert.ok(view.detail.header.length&&view.detail.rows.length,id)
    assert.ok(view.note.length>20,id)
    assert.doesNotThrow(()=>structuredClone(view),id)
    assert.deepEqual({options:ctx.options,config:ctx.link.config,evidence:ctx.evidence},before,id)
  }
  assert.throws(()=>channels(context('unknown')),/Channel instrument/)
})

test('language branches and fixed inputs are deterministic',()=>{
  const first=channels(context('response','en')),second=channels(context('response','en')),zh=channels(context('response','zh'))
  assert.deepEqual(first,second)
  assert.notEqual(first.note,zh.note)
  assert.notEqual(first.metrics[0].name,zh.metrics[0].name)
})

test('Smith page follows exact renderer contract',()=>{
  const english=channels(context('smith','en')),chinese=channels(context('smith','zh'))
  const plot=english.plots[0]
  assert.equal(plot.type,'line')
  assert.equal(plot.smith,true)
  assert.deepEqual(plot.xRange,[-1,1])
  assert.deepEqual(plot.yRange,[-1,1])
  assert.ok(plot.lines.every(row=>Number.isInteger(row.color)))
  assert.equal(english.metrics[2].name,'Max singular value')
  assert.equal(chinese.metrics[2].name,'最大奇异值')
  assert.ok(!english.metrics.some(row=>/power gain/i.test(row.name)))
  assert.ok(!chinese.metrics.some(row=>/功率增益/.test(row.name)))
})

test('imported response stays measured while nonuniform TDR falls back explicitly',()=>{
  const network={sweep:boardSweep(link.config,129)}
  network.sweep.frequenciesHz=network.sweep.frequenciesHz.map((value,index)=>value+(index>1?index:0))
  const imported={...link,network}
  assert.equal(channels(context('response','en',imported)).metrics[0].value,'Imported measured network')
  assert.equal(channels(context('tdr','en',imported)).metrics[0].value,'Built-in simulated board')
  assert.match(channels(context('fixture','en',imported)).note,/built-in left and right fixtures/)
})

test('physical diagnostics are finite and scientifically consistent',()=>{
  const topology=topologyProfile(link.config)
  assert.ok(Math.abs(topology.lengthM-link.config.length*1e-3)<1e-12)
  assert.ok(topology.impedanceOhm.every(Number.isFinite))
  const frequency=frequencyDiagnostics(link,65)
  assert.equal(frequency.frequencyHz.length,65)
  assert.ok(frequency.insertionDb.every(Number.isFinite))
  assert.ok(frequency.groupDelayS.every(Number.isFinite))
  const tdr=timeDomainDiagnostics(link,'hann')
  assert.ok(tdr.timeS.length<=193&&tdr.timeS.length>=2)
  assert.ok(tdr.reflection.every(Number.isFinite))
  const fixture=fixtureClosure(link.config)
  assert.ok(fixture.dutError<1e-10)
  assert.ok(fixture.closureError<1e-10)
  assert.equal(fixture.summary.validPoints,65)
  assert.equal(fixture.repeatCount,8)
  assert.equal(fixture.degreesOfFreedom,7)
  assert.ok(fixture.uncertaintyS21.every(value=>value>0&&Number.isFinite(value)))
})

test('measurement evidence preserves retained values and rejects omissions',()=>{
  const result=measurementEvidence(evidence)
  assert.equal(result.frequencies,evidence.measurements.frequencies)
  assert.equal(result.paths.length,evidence.replays.paths.length)
  assert.deepEqual(result.sources[0].bandsGHz,evidence.measurements.board.bandsGHz)
  assert.throws(()=>measurementEvidence({}),/Measurement evidence/)
})

test('nonfinite and invalid physical inputs fail deterministically',()=>{
  assert.throws(()=>topologyProfile({...link.config,length:Number.NaN}),/finite|length/i)
  assert.throws(()=>timeDomainDiagnostics({...link,config:{...link.config,velocity:Number.NaN}}),/finite/)
  assert.throws(()=>timeDomainDiagnostics(link,'triangle'),/window/)
  assert.throws(()=>frequencyDiagnostics({...link,network:{sweep:{ports:2,parameter:'S',referenceOhm:50,frequenciesHz:[0,1],s:[[[0,0],[1,0],[1,0],[0,0]],[[Number.NaN,0],[1,0],[1,0],[0,0]]]}}}),/Finite|finite/)
})

test('every visible option changes its page data and visible text has no semicolons',()=>{
  const hann=context('tdr')
  const rect=context('tdr')
  rect.options.window='rect'
  const hannView=channels(hann),rectView=channels(rect)
  assert.notDeepEqual(hannView.plots,rectView.plots)
  assert.equal(rectView.detail.rows[0][0],'rect')
  const quiet=channels(context('coupling','en',simulate({count:2048,training:256,coupling:-80,skew:-2})))
  const loud=channels(context('coupling','en',simulate({count:2048,training:256,coupling:-6,skew:2})))
  assert.notEqual(quiet.metrics[0].value,loud.metrics[0].value)
  assert.notDeepEqual(quiet.plots,loud.plots)
  for (const id of ids) {
    const view=channels(context(id))
    const strings=[]
    const visit=value=>{
      if (typeof value==='string') strings.push(value)
      else if (Array.isArray(value)) value.forEach(visit)
      else if (value&&typeof value==='object') Object.values(value).forEach(visit)
    }
    visit(view)
    assert.equal(strings.some(value=>/[;；]/.test(value)),false,id)
  }
})

test('pulse metrics use complete arrays even when display sampling misses the peak',()=>{
  const length=513,rxPulse=Array(length).fill(0),rawPulse=Array(length).fill(0),crossPulse=Array(length).fill(0)
  rxPulse[257]=-9
  rawPulse[255]=7
  crossPulse[259]=5
  const peaks=pulsePeaks({rxPulse,rawPulse,crossPulse})
  assert.deepEqual(peaks,{rx:9,raw:7,cross:5})
  const display=Array.from({length:17},(_,i)=>Math.round(i*(length-1)/16))
  assert.ok(Math.max(...display.map(i=>Math.abs(rxPulse[i])))<peaks.rx)
  assert.ok(Math.max(...display.map(i=>Math.abs(rawPulse[i])))<peaks.raw)
  assert.ok(Math.max(...display.map(i=>Math.abs(crossPulse[i])))<peaks.cross)
  const page=channels(context('pulse'))
  const real=pulsePeaks(link.data.pulse)
  assert.equal(page.metrics[1].value,fmt(real.rx))
  assert.equal(page.metrics[2].value,fmt(real.raw))
  assert.equal(page.metrics[3].value,fmt(real.cross))
  assert.equal(page.plots.length,2)
  assert.ok(page.plots[0].lines[0].x.every(value=>Math.abs(value)<=6))
  assert.ok(page.plots[1].lines[0].x.some(value=>Math.abs(value)>6))
})

test('response uses pulse insertion loss and the nearest full-grid group-delay bin',()=>{
  const diagnostics=frequencyDiagnostics(link)
  const page=channels(context('response'))
  assert.equal(page.metrics[2].value,fmt(link.data.pulse.il))
  assert.equal(page.metrics[3].value,fmt(diagnostics.groupDelayAtNearestS*1e9))
  const full=frequencyDiagnostics(link,1025)
  assert.equal(diagnostics.nearestFrequencyHz,full.nearestFrequencyHz)
  assert.equal(diagnostics.groupDelayAtNearestS,full.groupDelayAtNearestS)
})

test('coupling uses the complete pulse and applies fractional skew before locating the peak',()=>{
  const config={...link.config,skew:-0.03125,coupling:-20}
  const time=link.data.pulse.time
  const rxPulse=new Float64Array(time.length)
  const crossPulse=new Float64Array(time.length)
  rxPulse[1051]=2
  crossPulse[1677]=-3
  const view=channels(context('coupling','en',{config,data:{pulse:{time,rxPulse,crossPulse}}}))
  assert.equal(view.metrics[2].value,'0.15')
  assert.equal(view.metrics[3].value,'7.5%')
  assert.equal(view.plots[1].lines[0].y.length,time.length)
  assert.equal(view.plots[1].lines[0].y[1051],2)
  for (const i of [1676,1677]) assert.ok(Math.abs(view.plots[1].lines[1].y[i]+.15)<1e-14)
})
test('fixture repeatability is deterministic and drives curve, table, and metrics',()=>{
  const first=fixtureClosure(link.config),second=fixtureClosure(link.config)
  assert.deepEqual(first,second)
  const page=channels(context('fixture'))
  assert.equal(page.metrics[0].value,String(first.repeatCount))
  assert.equal(page.metrics[1].value,String(first.degreesOfFreedom))
  assert.deepEqual(page.plots[1].lines[0].y,first.uncertaintyS21)
  assert.deepEqual(page.plots[1].lines[1].y,first.confidence95S21)
  assert.ok(page.detail.rows.length>=6)
})

test('human-facing copy describes method and scope without implementation-process wording',()=>{
  const forbidden=/不会|改标|fallback|falls back|relabel|实现过程|自动修复|explicitly/i
  for (const id of ids) {
    const view=channels(context(id))
    const visible=JSON.stringify({metrics:view.metrics,detail:view.detail,note:view.note,options:view.options})
    assert.doesNotMatch(visible,forbidden,id)
  }
})
