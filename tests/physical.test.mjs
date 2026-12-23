import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULTS,CONTROLS,settings,projectJson,readProject } from '../src/settings.mjs'
import { bitSource,generateSymbols,frame,txSymbols,errorBits } from '../src/symbols.mjs'
import { board,boardSweep,SPS,linkPulse,frontEnd,superpose,timingNoise,analog,acquire,scalarFit } from '../src/physical.mjs'
import { simulate,summary,retime } from '../src/link.mjs'
import { series,total,rms,TAU,lin } from '../src/math.mjs'
import { quantizer,sampleClock,welch,loopResponse,timingSummary } from '../src/clock.mjs'

const near=(x,y,e=1e-10)=>assert.ok(Math.abs(x-y)<e,x+' ≠ '+y)
test('configuration round-trips every physical setting',()=>{
  assert.deepEqual(readProject(projectJson(DEFAULTS)),DEFAULTS)
  assert.equal(Object.keys(CONTROLS).length,Object.keys(DEFAULTS).length)
})
test('project schema is closed to extra keys and implicit conversion',()=>{
  assert.throws(()=>settings({RATE:20}))
  assert.throws(()=>settings({count:'4096'}))
  assert.throws(()=>settings({seed:0}))
  assert.throws(()=>settings({seed:2.1}))
  assert.throws(()=>settings({rate:NaN}))
  assert.throws(()=>settings(JSON.parse('{"__proto__":true}')))
  assert.throws(()=>readProject('{}'))
  assert.throws(()=>readProject(projectJson(DEFAULTS).replace('LaneScope/1','LaneScope/2')))
})
test('validation accepts the specified endpoints for each control',()=>{
  for (const [key,d] of Object.entries(CONTROLS)) {
    for (const val of d.choices??[d.min,d.max]) assert.equal(settings({[key]:val})[key],val)
    if (!d.choices) assert.throws(()=>settings({[key]:d.max+1}))
  }
})
for (const [kind,bits] of [['PRBS7',7],['PRBS15',15]]) test(kind+' returns after a maximal-length cycle',()=>{
  const u=bitSource(kind,23)
  const period=2**bits-1
  const seq=Array.from({length:period},u)
  assert.equal(total(seq),2**(bits-1))
  assert.deepEqual(seq,Array.from({length:period},u))
  const unique=new Set()
  for (let k=0;k<period;k++) {
    let v=0
    for (let j=0;j<bits;j++) v=2*v+seq[(k+j)%period]
    unique.add(v)
  }
  assert.equal(unique.size,period)
})
test('all-zero PRBS seed is repaired deterministically',()=>{
  assert.equal(bitSource('PRBS31',0)(),bitSource('PRBS31',1)())
  assert.throws(()=>bitSource('IID',1))
})
test('stress patterns exercise runs and isolated pulses',()=>{
  const runs=generateSymbols('RUN16',64,1)
  assert.deepEqual([runs[0],runs[15],runs[16],runs[32],runs[48]],[-3,-3,-1,1,3])
  assert.equal(generateSymbols('PULSE',128,1).filter(x=>x>0).length,4)
})
test('training draws are unchanged by payload pattern',()=>{
  const a=frame(DEFAULTS),b=frame(settings({pattern:'PULSE'}))
  assert.deepEqual(a.symbols.slice(0,a.payloadStart),b.symbols.slice(0,b.payloadStart))
  assert.deepEqual(a.aggressor,b.aggressor)
  assert.notDeepEqual(a.symbols,b.symbols)
})
test('TX tap normalization fixes the worst-case swing',()=>{
  const tx=txSymbols(Float64Array.of(-3,3,-3),DEFAULTS)
  near(tx[1],3)
})
test('Gray bit error order is high then low',()=>{
  assert.deepEqual([...errorBits([-3,-1,1,3],[3,1,-3,1])],[1,0,1,0,1,1,0,1])
  assert.throws(()=>errorBits([1],[]))
})
test('RLGC section conversion recovers selected velocity and Z',()=>{
  const [line]=board(DEFAULTS).elements
  near(Math.sqrt(line.lHPerM/line.cFPerM),DEFAULTS.impedance)
  near(1/Math.sqrt(line.lHPerM*line.cFPerM)*1e-6,DEFAULTS.velocity)
})
test('board construction omits disabled via and bond',()=>{
  const cfg=settings({via:0,bond:0})
  const {elements}=board(cfg)
  assert.equal(elements.length,2)
  near(elements[0].lengthM+elements[1].lengthM,0.37)
  near(elements[0].lengthM/0.37,0.55)
})
test('strong attenuation preserves reciprocity in built-in board sweep',()=>{
  const sweep=boardSweep(settings({length:620,loss:30,rate:56}),65)
  for (const row of sweep.s) {
    assert.deepEqual(row[1],row[2])
    assert.ok(row.flat().every(Number.isFinite))
  }
})
test('lead network has unit DC gain and specified asymptotic boost',()=>{
  near(frontEnd(DEFAULTS,0).rx[0],1)
  near(Math.hypot(...frontEnd(DEFAULTS,1e18).ctle),lin(DEFAULTS.boost))
})
test('zero boost preserves calibrated noise RMS',()=>{
  const z=linkPulse(settings({boost:0}))
  near(z.noiseGain,1)
  z.frequencyRaw.forEach((v,i)=>v.forEach((x,j)=>near(x,z.frequencyRx[i][j],1e-14)))
  near(z.dt*DEFAULTS.rate*1e9*SPS,1)
})
test('a synthetic measured delay is removed without changing passband',()=>{
  const frequenciesHz=Array.from({length:401},(_,i)=>i*50e6)
  const s=frequenciesHz.map(f=>{
    const y=[0.5*Math.cos(TAU*f*3e-9),-0.5*Math.sin(TAU*f*3e-9)]
    return [[0,0],y,y,[0,0]]
  })
  const out=linkPulse(DEFAULTS,{sweep:{s,frequenciesHz}})
  near(out.delay*1e9,3)
  near(out.il,6.020599913279624)
  near(out.rise,25)
})
test('sparse pulse convolution respects sample stride',()=>{
  const x=superpose([1,-2],[3,2,1])
  assert.deepEqual([...x.slice(0,3)],[3,2,1])
  assert.deepEqual([...x.slice(SPS,SPS+3)],[-6,-4,-2])
})
test('clock drift is measured from first training sample',()=>{
  const t=timingNoise(settings({ppm:100,jitter:0,wander:0}),1100,64)
  near(t.error[64],0)
  near(t.error[1064],0.1)
})
test('input referred noise is repeatable across timing changes',()=>{
  const a=timingNoise(DEFAULTS,500,40)
  const b=timingNoise(settings({ppm:90,wander:0.3}),500,40)
  assert.deepEqual(a.jitter,b.jitter)
  assert.notDeepEqual(a.error,b.error)
})
test('fit preserves polarity inversion and zero residual',()=>{
  const fit=scalarFit([0,2,-2],[-3,-1,1],1,3)
  near(fit.gain,-0.5)
  near(fit.mse,0)
})
test('midrise ADC saturates with half-LSB reconstruction',()=>{
  const q=quantizer(3,4)
  near(q.convert(8),3.5)
  near(q.convert(-8),-3.5)
  near(q.convert(0),0.5)
  assert.equal(q.code(0),4)
  assert.throws(()=>quantizer(0,0))
})
test('Welch integration recovers coherent sinusoid power',()=>{
  const v=series(2048,i=>3+Math.cos(TAU*24*i/512))
  const {psd,segments}=welch(v,512)
  near(total(psd)/512,0.5)
  assert.equal(psd.indexOf(Math.max(...psd)),24)
  assert.equal(segments,7)
  assert.throws(()=>welch(v,513))
})
test('linearized clock loop tracks very slow sinusoidal jitter',()=>{
  const {tracking,error}=loopResponse(0.03)
  near(tracking[0],1,1e-5)
  assert.ok(error[0]<1e-5&&tracking.at(-1)<0.05)
  assert.throws(()=>loopResponse(-0.1))
})
const link=simulate()
test('ADC bins account for every payload sample',()=>{
  assert.equal(total(link.clock.counts),link.config.count)
  assert.equal(link.clock.clipped,0)
  assert.equal(timingSummary(link.data,link.clock).outside,0)
})
test('default acquisition is reproducible',()=>{
  near(link.acquisition.phase,0.25)
  near(link.acquisition.gain,3.3608344474475365,1e-8)
  assert.equal(summary(link).payloadBits,8192)
  near(summary(link).lossDb,23.49515341064,1e-8)
})
test('clipping increases when converter range contracts',()=>{
  const clipped=retime(link,{fullScale:2})
  assert.ok(clipped.clock.clipped>100)
  assert.equal(clipped.data,link.data)
  assert.throws(()=>retime(link,{noise:9}))
})
test('phase offsets reuse analog waveform without redrawing jitter',()=>{
  const shifted=retime(link,{phase:0.125})
  near(shifted.clock.position[150]-link.clock.position[150],2)
  assert.notDeepEqual(shifted.clock.values,link.clock.values)
})
test('PI controller is open during training and bounded under drift',()=>{
  const c=settings({ppm:120,clock:'tracking',count:8192})
  const a=analog(c)
  const k=sampleClock(c,a,acquire(a))
  assert.ok(k.command.slice(0,a.payloadStart).every(x=>x===0))
  assert.ok(k.frequency.every(x=>Math.abs(x)<=0.0005))
  assert.ok(k.command.every(x=>Math.abs(x)<=4))
  assert.ok(rms(k.command)>0)
})
test('encoded payload injection changes no training labels',()=>{
  const c=settings({count:2048})
  const payload=new Float64Array(c.count).fill(-1)
  const a=analog(c,null,payload)
  assert.deepEqual(a.symbols.slice(a.payloadStart,a.end),payload)
  assert.deepEqual(a.symbols.slice(0,a.payloadStart),frame(c).symbols.slice(0,a.payloadStart))
  assert.throws(()=>analog(c,null,[1]))
})
