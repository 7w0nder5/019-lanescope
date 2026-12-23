import { sweepChannel } from '../../src/channel.mjs'
import { impulseResponse, tdrTrace, invertTdr, fitRlgc } from '../../src/tdr.mjs'
import { writeTouchstone, parseTouchstone } from '../../src/touchstone.mjs'

const { writeFile } = await import('node:fs/promises')
const { fileURLToPath } = await import('node:url')
const { dirname, join } = await import('node:path')

const outputDirectory = dirname(fileURLToPath(import.meta.url))

const lineSection = {
  lengthM: 0.1,
  rOhmPerM: 0.25,
  lHPerM: 400e-9,
  gSPerM: 2e-6,
  cFPerM: 160e-12,
  skinOhmPerMPerSqrtHz: 0,
  lossTangent: 0
}

const model = { referenceOhm: 50, elements: [{ kind: 'line', ...lineSection }] }
const frequenciesHz = Array.from({ length: 31 }, (_, index) => 1e6 + index * (2999e6 / 30))
const sweep = sweepChannel(model, frequenciesHz)

const tdrModel = {
  referenceOhm: 50,
  elements: [
    { kind: 'line', ...lineSection, lengthM: 0.06 },
    { kind: 'shunt', conductanceS: 0, capacitanceF: 0.35e-12, inductanceH: 0 },
    { kind: 'line', ...lineSection, lengthM: 0.04 }
  ]
}
const tdrFrequenciesHz = Array.from({ length: 257 }, (_, index) => index * 31.25e6)
const tdrSweep = sweepChannel(tdrModel, tdrFrequenciesHz)
const pulse = impulseResponse(tdrSweep, { channel: 'S21', window: 'hann', riseTimeS: 35e-12 })
const trace = tdrTrace(tdrSweep, { window: 'hann', riseTimeS: 35e-12, velocityMps: 125e6 })
const inversion = invertTdr(trace, {
  referenceOhm: 50,
  velocityMps: 125e6,
  minTimeS: 0.4e-9,
  maxTimeS: 2e-9,
  guardSamples: 1
})

const fitFrequenciesHz = Array.from({ length: 33 }, (_, index) => index * 125e6)
const fitObserved = sweepChannel(model, fitFrequenciesHz)
const fitInitial = { ...lineSection, rOhmPerM: 0.6, cFPerM: 145e-12 }
const fit = fitRlgc(fitObserved, fitInitial, {
  lengthM: [0.08, 0.12],
  rOhmPerM: [0.05, 0.8],
  lHPerM: [350e-9, 450e-9],
  gSPerM: [0, 1e-5],
  cFPerM: [140e-12, 180e-12],
  skinOhmPerMPerSqrtHz: [0, 1e-6],
  lossTangent: [0, 0.001]
}, { passes: 8, channel: 'S11+S21' })

const touchstoneText = writeTouchstone(sweep, { unit: 'GHz', format: 'RI', precision: 12 })
const touchstoneRoundTrip = parseTouchstone(touchstoneText)

const benchmarks = []
for (const points of [129, 257, 513, 1025, 2049]) {
  const frequencies = Array.from({ length: points }, (_, index) => index * 10e6)
  const data = sweepChannel(model, frequencies)
  const start = performance.now()
  const result = impulseResponse(data, { channel: 'S21', window: 'hann', riseTimeS: 0 })
  benchmarks.push({ oneSidedPoints: points, outputSamples: result.response.length, elapsedMs: performance.now() - start })
}

const record = {
  schema: 'lanescope-line-v1',
  generator: { runtime: process.version, command: 'node validation/line/generate.mjs' },
  distributedLine: { model, frequenciesHz, s: sweep.s },
  tdr: {
    model: tdrModel,
    frequenciesHz: tdrFrequenciesHz,
    pulsePeak: pulse.peak,
    inversion,
    maxFiniteImpedanceOhm: Math.max(...trace.impedanceOhm.filter(Number.isFinite).map(Math.abs))
  },
  fit: { initialSection: fitInitial, result: fit },
  touchstone: {
    bytes: new TextEncoder().encode(touchstoneText).length,
    roundTripPoints: touchstoneRoundTrip.frequenciesHz.length,
    firstRecord: touchstoneText.split('\n').slice(0, 3)
  },
  inverseDftBenchmark: benchmarks
}

await writeFile(join(outputDirectory, 'vectors.json'), JSON.stringify(record, null, 2) + '\n')
console.log(JSON.stringify({ output: 'validation/line/vectors.json', points: frequenciesHz.length, benchmarks }, null, 2))
