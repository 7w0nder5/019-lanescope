// Each line contains reset-before, Q8 sample, reference Gray, FFE, DFE,
// and the expected 23-bit transaction. No laboratory ADC values are implied.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { simulate } from '../src/link.mjs'
import { hardwareReplay } from '../src/equalizer.mjs'
import { grayCode } from '../src/symbols.mjs'
import { createHardwareState, stepHardware } from '../src/hardware.mjs'
import { readNetwork } from '../src/mixed.mjs'

const archive = JSON.parse(readFileSync(new URL('../validation/measurements/replays.json', import.meta.url)))
const [directory, vectors] = process.argv.slice(2)
const source = 'P1TX1_P2RX1.s4p'
const word = v => (v & 65535).toString(16).padStart(4, '0')
const taps = a => a.map(word).reverse().join('')
const rows = []
const shared = new Map()
const seeds = [19019, 19020, 19021, 19022]

function replay(link, weights, exportVectors) {
  const { clock, data: { trainStart, payloadStart, end, symbols } } = link
  const { ffeTapsQ14, dfeTapsQ14 } = weights
  const packed = taps(ffeTapsQ14)+' '+taps(dfeTapsQ14)
  let state = createHardwareState(), errors = 0
  const lines = []
  for (let i=trainStart; i<end; i++) {
    const x = clock.values[i+1] * 256
    const sampleQ8 = Math.max(-32768,Math.min(32767,Math.sign(x)*Math.round(Math.abs(x))))
    const referenceGray = grayCode(symbols[i])
    const step = stepHardware(state, {rstN:true, inValid:true, outReady:true,
      sampleQ8, referenceGray, ffeTapsQ14, dfeTapsQ14})
    state = step.state
    const p = step.ports
    if (i>=payloadStart) errors += p.bitErrors
    if (exportVectors) {
      const result = (p.arithmeticSaturated<<22)|(p.bitErrors<<20)|(p.gray<<18)|(p.equalizedQ8&0x3ffff)
      lines.push([Number(i===trainStart), word(sampleQ8), referenceGray, packed, result.toString(16)].join(' '))
    }
  }
  if (exportVectors) appendFileSync(vectors,lines.join('\n')+'\n')
  return errors
}

for (const entry of archive.paths) {
  const network = readNetwork(readFileSync(join(directory,entry.file),'ascii'),4,'13|24')
  const local = [], transferred = [], floating = []
  for (const seed of seeds) {
    const link = simulate({...archive.settings[entry.source],seed},network)
    const {config,data,clock} = link
    assert.equal(data.payloadStart-data.trainStart,1024)
    assert.equal(data.end-data.payloadStart,4096)
    const rx = hardwareReplay(config,data,clock)
    const baseline = seed === seeds[0]
    const own = replay(link,rx,baseline)
    assert.equal(own,rx.fixed.bitErrors)
    if (baseline) assert.equal(own,entry.fixed)
    local.push(own)
    floating.push(rx.floating.bitErrors)
    if (entry.source !== 'cable') continue
    const sequence = createHash('sha256').update(Uint8Array.from(
      data.symbols.subarray(data.trainStart,data.end),grayCode)).digest('hex')
    if (entry.file===source) {
      shared.set(seed,{sequence,ffeTapsQ14:rx.ffeTapsQ14,dfeTapsQ14:rx.dfeTapsQ14})
    } else {
      const original = shared.get(seed)
      assert.equal(sequence,original.sequence)
      transferred.push(replay(link,original,baseline))
    }
  }
  rows.push({file:entry.file,local,transferred,floating})
}
assert.equal(rows.length,17)
const targets = rows.filter(r=>r.transferred.length)
assert.equal(targets.length,15)
const sum = values => values.reduce((a,b)=>a+b,0)
const gain = targets.flatMap(r=>r.local.map((v,i)=>r.transferred[i]-v))
const summary = {
  paths:targets.length, pairedPayloadBits:targets.length*seeds.length*8192,
  transferredErrors:sum(targets.flatMap(r=>r.transferred)),
  localErrors:sum(targets.flatMap(r=>r.local)),
  localBetter:gain.filter(v=>v>0).length, same:gain.filter(v=>v===0).length,
  localWorse:gain.filter(v=>v<0).length
}
console.log(JSON.stringify({source,seeds,settings:archive.settings,summary,rows},null,2))
