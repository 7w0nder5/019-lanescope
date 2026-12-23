import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { simulate } from '../src/link.mjs'
import { settings } from '../src/settings.mjs'
import { total } from '../src/math.mjs'
import { TIMING_APERTURE_UI,txFrequencyResponse,frontEndResponse,receiverNoiseBudget,adcDiagnostics,timingDiagnostics,loopTransfer,jitterSpectrum,jitterTolerance } from '../src/jitter.mjs'
import { frontend } from '../web/frontend.mjs'

const IDS=['tx','ctle','noise','adc','timing','loop','spectrum','scan']
test('spectral peaks exclude tied DC and distinguish zero AC power',()=>{
  const link=simulate({count:2048,training:256,jitter:0,wander:0,ppm:0})
  const ctx=context(link,'spectrum')
  const zero=frontend(ctx)
  assert.equal(zero.metrics[2].value,'—')
  assert.equal(zero.detail.rows[1][1],'—')
  ctx.memo=()=>({injected:[1,2,0],residual:[1,0,1],frequency:[0,.25,.5],segments:1})
  const tied=frontend(ctx)
  assert.equal(tied.metrics[2].value,'0.25')
  assert.equal(tied.detail.rows[1][1],'0.5')
})
const close=(actual,expected,tolerance=1e-10)=>assert.ok(Math.abs(actual-expected)<=tolerance,actual+' != '+expected)

function context(link,id,language='en',options={}) {
  const cache=new Map()
  return {
    id,
    t:(zh,en)=>language==='zh'?zh:en,
    options,
    link,
    memo:(key,calculate)=>{
      if (!cache.has(key)) cache.set(key,calculate())
      return cache.get(key)
    },
    evidence:{measurements:{frequencies:352011},replays:{paths:[]}}
  }
}

const link=simulate({count:2048,training:256})

test('all eight front-end pages are synchronous structured-clone screens',()=>{
  for (const id of IDS) {
    const ctx=context(link,id,'en',id==='scan'?{amplitudeSteps:5}:{})
    const result=frontend(ctx)
    assert.equal(typeof result?.then,'undefined',id)
    assert.equal(result.metrics.length,4,id)
    assert.ok(result.plots.length>=1&&result.plots.length<=3,id)
    assert.ok(result.detail.header.length>0&&result.detail.rows.length>0,id)
    assert.ok(result.note.length>20,id)
    assert.ok(Array.isArray(result.options),id)
    assert.deepEqual(structuredClone(result),result,id)
    for (const plot of result.plots) {
      assert.ok(['line','grid'].includes(plot.type),id)
      if (plot.type==='line') for (const row of plot.lines) {
        assert.equal(row.x.length,row.y.length,id)
        if (Object.hasOwn(row,'color')) assert.ok(Number.isSafeInteger(row.color),id)
      }
      if (plot.type==='grid') {
        assert.equal(plot.z.length,plot.x.length,id)
        assert.ok(plot.z.every(column=>column.length===plot.y.length),id)
        const dx=plot.x[1]-plot.x[0],dy=plot.y[1]-plot.y[0]
        for (let i=2;i<plot.x.length;i++) close(plot.x[i]-plot.x[i-1],dx,1e-9)
        for (let i=2;i<plot.y.length;i++) close(plot.y[i]-plot.y[i-1],dy,1e-12)
      }
    }
  }
})

test('Chinese and English branches preserve layout and translate notes',()=>{
  for (const id of IDS) {
    const options=id==='scan'?{amplitudeSteps:5}:{}
    const zh=frontend(context(link,id,'zh',options))
    const en=frontend(context(link,id,'en',options))
    assert.equal(zh.metrics.length,en.metrics.length)
    assert.equal(zh.plots.length,en.plots.length)
    assert.notEqual(zh.note,en.note,id)
  }
})

test('page generation is deterministic and does not mutate link, options, or evidence',()=>{
  const before={config:{...link.config},sample:link.data.wave[123],clock:link.clock.values[300],expected:link.rx.expected[10]}
  const options={amplitudeSteps:5,additionalErrors:1}
  const evidence={measurements:{frequencies:352011},replays:{paths:[]}}
  const make=()=>{
    const ctx=context(link,'scan','en',options)
    ctx.evidence=evidence
    return frontend(ctx)
  }
  assert.deepEqual(make(),make())
  assert.deepEqual(link.config,before.config)
  assert.equal(link.data.wave[123],before.sample)
  assert.equal(link.clock.values[300],before.clock)
  assert.equal(link.rx.expected[10],before.expected)
  assert.deepEqual(options,{amplitudeSteps:5,additionalErrors:1})
  assert.deepEqual(evidence,{measurements:{frequencies:352011},replays:{paths:[]}})
  assert.throws(()=>frontend(context(link,'other')),/Front-end instrument/)
  assert.throws(()=>frontend(null),/Front-end context/)
})

test('TX and CTLE responses obey exact limiting cases',()=>{
  const flat=txFrequencyResponse({pre:0,post:0},17)
  assert.deepEqual(flat.taps,[0,1,0])
  assert.ok(flat.magnitude.every(x=>x===1))
  assert.ok(flat.magnitudeDb.every(x=>x===0))
  const ctle=frontEndResponse(settings({boost:0}),33)
  assert.ok(ctle.ctle.every(x=>Math.abs(x-1)<1e-12))
  assert.ok(ctle.combined.every((x,i)=>Math.abs(x-ctle.pole[i])<1e-12))
  assert.throws(()=>txFrequencyResponse({pre:NaN,post:0}),/pre must be finite/)
  assert.throws(()=>frontEndResponse({rate:NaN}),/rate must be finite/)
})

test('sampled noise and ADC budgets reconcile current payload data',()=>{
  const budget=receiverNoiseBudget(link)
  assert.equal(budget.sampleCount,link.config.count)
  for (const value of Object.values(budget.rms)) assert.ok(Number.isFinite(value)&&value>=0)
  assert.equal(budget.series.signal.length,link.config.count)
  const adc=adcDiagnostics(link)
  assert.equal(adc.codes,2**link.config.bits)
  assert.equal(total(adc.counts),link.config.count)
  assert.equal(adc.clipped,link.clock.clipped)
  assert.ok(adc.quantizationRms<=adc.lsb/2+1e-12)
})

test('timing, loop, and Welch diagnostics retain project units and bounds',()=>{
  const timing=timingDiagnostics(link)
  assert.equal(TIMING_APERTURE_UI,0.5)
  assert.equal(timing.apertureUi,0.5)
  assert.equal(timing.sampleCount,link.config.count)
  assert.equal(timing.series.residual.length,link.config.count)
  assert.ok(timing.summary.outside>=0&&timing.summary.outside<=link.config.count)
  const loop=loopTransfer(link.config.loop,64)
  assert.equal(loop.frequency.length,64)
  assert.ok(loop.error[0]<loop.error.at(-1))
  assert.ok(loop.tracking[0]>loop.tracking.at(-1))
  const spectrum=jitterSpectrum(link,256)
  assert.equal(spectrum.frequency.length,129)
  assert.equal(spectrum.injected.length,129)
  assert.ok(spectrum.segments>1)
  assert.throws(()=>jitterSpectrum(link,255),/Welch window length/)
})

test('peak-to-peak timing excludes an artificial zero reference',()=>{
  for (const phase of [0.4,-0.4]) {
    const fixed=simulate({count:2048,training:256,phase,jitter:0,wander:0,ppm:0,clock:'fixed'})
    const timing=timingDiagnostics(fixed)
    assert.ok(timing.series.residual.every(value=>value===phase))
    assert.equal(timing.peakUi,0)
    close(timing.rmsUi,Math.abs(phase),1e-12)
  }
})

test('jitter tolerance performs real resampling with a data-derived pass rule',()=>{
  const clean=simulate({count:2048,training:256,jitter:0,wander:0,noise:0,coupling:-80,clock:'fixed'})
  const result=jitterTolerance(clean,{frequencySteps:3,amplitudeSteps:7,additionalErrors:0})
  assert.deepEqual(Array.from(result.frequenciesMilliUi),[0.1,40.050000000000004,80])
  assert.deepEqual(Array.from(result.baselineBitErrors),[0,0,0])
  for (let f=0;f<result.bitErrors.length;f++) {
    const column=result.bitErrors[f]
    const passing=Array.from(column,(errors,i)=>errors<=result.baselineBitErrors[f]?i:-1).filter(i=>i>=0)
    close(result.toleranceUi[f],result.amplitudesUi[passing.at(-1)],1e-15)
    assert.ok(column.at(-1)>0)
  }
  close(result.toleranceUi[0],0.11666666666666665,1e-15)
  assert.match(result.convention,/zero-SJ baseline/)
  assert.throws(()=>jitterTolerance(clean,{frequencySteps:1}),/Frequency steps/)
  assert.throws(()=>jitterTolerance(clean,{unknown:1}),/Unknown jitter tolerance option/)
})

test('production modules preserve browser ESM formatting constraints',()=>{
  for (const path of ['src/jitter.mjs','web/frontend.mjs']) {
    const source=readFileSync(new URL('../'+path,import.meta.url),'utf8')
    for (const line of source.split(/\r?\n/)) {
      if (line.startsWith('import ')) assert.match(line,/^import \{ [^\n]+ \} from '\.\.?(?:\/[^']+)+\.mjs'$/)
      assert.ok(!line.trimEnd().endsWith(';'),path+': '+line)
    }
  }
  assert.match(readFileSync(new URL('../web/frontend.mjs',import.meta.url),'utf8'),/export function frontend\(ctx\)/)
})
