// Factorial stratification. Each physical channel is reused with two
// independent training/payload/noise draws. Analysis clusters by channel.
import { splitMix } from '../../src/math.mjs'
import { settings } from '../../src/settings.mjs'
import { simulate } from '../../src/link.mjs'
import { trainEqualizer,specification,detect,hardwareReplay } from '../../src/equalizer.mjs'
import { sequenceReceivers } from '../../src/trellis.mjs'
import { grayCode } from '../../src/symbols.mjs'

export const CELLS=128
export const CHANNELS=131072
export const BITS=4096
export const PATHS=['adc','linear','dfe','oracle','nlms','rls','viterbi','bcjr','fixed']
export const COLUMNS=['id','replica','seed','milliDb','clips',...PATHS,'longest','limited']

export function draw(id,replica) {
  if (!Number.isSafeInteger(id)||id<0||id>=CHANNELS||![0,1].includes(replica)) throw RangeError('Study address')
  const u=splitMix(700000000000+id)
  const pick=(a,b)=>a+(b-a)*u()
  const factor=id%CELLS
  const rate=[10.3125,20,26.5625,53.125][factor&3]
  const length=60+100*((factor>>2)&3)+Math.floor(100*u())
  const base={
    seed:590000000+2*id+replica,
    count:BITS/2, training:512, pattern:'IID',
    rate,length,velocity:Math.floor(pick(151,181)),impedance:pick(45,55),
    rise:pick(0.22,0.56)*1000/rate, height:Math.floor(pick(520,970)),
    pre:pick(0,0.09),post:pick(0,0.2),inner:pick(0.9,1.1),
    loss:pick(6,17),skin:pick(1.4,4.6),via:pick(0.04,0.38),bond:pick(0.08,0.48),
    fault:Math.floor(pick(12,89)),stepZ:pick(-12,12),
    noise:pick(2,10),coupling:pick(-40,-17),skew:pick(-1,1),
    jitter:(factor&64)?pick(0.025,0.065):pick(0.003,0.022),
    wander:pick(0.01,0.09),jitterRate:pick(0.5,20),
    boost:(factor&16)?pick(7,12):pick(0,5),zero:pick(0.1,0.3),bandwidth:pick(0.6,1.1),
    bits:(factor&32)?8:5,fullScale:pick(4,6),phase:pick(-0.055,0.055),
    clock:'fixed',ppm:0,ffe:7,dfe:3,algorithm:'QR',ridge:0.004,mu:0.14,forgetting:0.998
  }
  return settings(base)
}

export function trial(id,replica) {
  const config=draw(id,replica)
  const {data,clock,rx}=simulate(config)
  const {trainStart,payloadStart:start,end,symbols}=data
  const {values}=clock
  const train=algorithm=>{
    const eq=trainEqualizer(values,symbols,trainStart,start,specification(config,{algorithm}))
    const got=detect(values,symbols,start,end,eq)
    let errors=0
    for (let i=0;i<config.count;i++) {
      const mask=grayCode(got.decisions[i])^grayCode(rx.expected[i])
      errors+=(mask&1)+(mask>>1)
    }
    return errors
  }
  const {ml,soft}=sequenceReceivers(config,data,clock,2)
  const hw=hardwareReplay(config,data,clock)
  const row=[id,replica,config.seed,Math.round(1000*data.pulse.il),clock.clipped,
    rx.adc.bitErrors,rx.linear.bitErrors,rx.dfe.bitErrors,rx.genie.bitErrors,
    train('NLMS'),train('RLS'),ml.bitErrors,soft.bitErrors,hw.fixed.bitErrors,rx.dfe.longest,hw.limited]
  if (row.length!==COLUMNS.length||!row.every(Number.isSafeInteger)||
    !row.slice(5,14).every(x=>x>=0 && x<=BITS)) throw RangeError('Invalid paired row')
  return row.join(',')
}
