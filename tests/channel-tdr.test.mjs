import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LINE_SECTION, sweepChannel } from '../src/channel.mjs'
import { impulseResponse, tdrTrace, invertTdr, fitRlgc } from '../src/tdr.mjs'

const frequencies = count => Array.from({ length: count }, (_, index) => index * 50e6)
const section = {
  lengthM: 0.08,
  rOhmPerM: 0.18,
  lHPerM: 400e-9,
  gSPerM: 1e-6,
  cFPerM: 160e-12,
  skinOhmPerMPerSqrtHz: 1e-5,
  lossTangent: 0.002
}

test('lossless line impulse peak tracks propagation delay', () => {
  const ideal = { ...DEFAULT_LINE_SECTION, lengthM: 0.1, rOhmPerM: 0, gSPerM: 0, skinOhmPerMPerSqrtHz: 0, lossTangent: 0 }
  const sweep = sweepChannel({ referenceOhm: 50, elements: [{ kind: 'line', ...ideal }] }, frequencies(257))
  const impulse = impulseResponse(sweep, { channel: 'S21', window: 'rect' })
  const expected = ideal.lengthM * Math.sqrt(ideal.lHPerM * ideal.cFPerM)
  assert.ok(Math.abs(impulse.peak.timeS - expected) <= impulse.sampleIntervalS, `${impulse.peak.timeS} != ${expected}`)
  assert.ok(impulse.peak.absolute > 0.6)
})

test('TDR finds a capacitive discontinuity and provides finite impedance', () => {
  const model = {
    referenceOhm: 50,
    elements: [
      { kind: 'line', ...section, lengthM: 0.04 },
      { kind: 'shunt', conductanceS: 0, capacitanceF: 0.8e-12, inductanceH: 0 },
      { kind: 'line', ...section, lengthM: 0.04 }
    ]
  }
  const sweep = sweepChannel(model, frequencies(513))
  const velocityMps = 1 / Math.sqrt(section.lHPerM * section.cFPerM)
  const trace = tdrTrace(sweep, { window: 'hann', riseTimeS: 12e-12, velocityMps })
  const result = invertTdr(trace, { referenceOhm: 50, velocityMps, minTimeS: 0.1e-9, maxTimeS: 1.5e-9, guardSamples: 2 })
  assert.ok(result.distanceM > 0.015 && result.distanceM < 0.07)
  assert.ok(Number.isFinite(result.impedanceOhm))
})

test('bounded RLGC fit reduces error and rejects unbounded browser work', () => {
  const observed = sweepChannel({ referenceOhm: 50, elements: [{ kind: 'line', ...section }] }, frequencies(65))
  const initial = { ...section, lengthM: 0.09, rOhmPerM: 0.3, lHPerM: 370e-9, cFPerM: 175e-12, lossTangent: 0.004 }
  const bounds = {
    lengthM: [0.06, 0.1],
    rOhmPerM: [0.1, 0.5],
    lHPerM: [320e-9, 480e-9],
    cFPerM: [130e-12, 200e-12],
    lossTangent: [0.0005, 0.008]
  }
  const first = fitRlgc(observed, initial, bounds, { passes: 1 })
  const fitted = fitRlgc(observed, initial, bounds, { passes: 9 })
  assert.ok(fitted.cost < first.cost * 0.5, `${fitted.cost} not below ${first.cost}`)
  assert.ok(Math.abs(fitted.section.lengthM - section.lengthM) < 0.003)
  const huge = sweepChannel({ referenceOhm: 50, elements: [{ kind: 'line', ...section }] }, frequencies(2050))
  assert.throws(() => impulseResponse(huge), /2049-point/)
  assert.throws(() => invertTdr({ timeS: [0, 1, 2], reflection: [0, 0, 0] }, { referenceOhm: 50, velocityMps: 1e8 }), /matching/)
  assert.throws(() => invertTdr({ timeS: [0, 1, 2, 2, 4], reflection: [0, 0, 0.1, 0.1, 0.1] }, { referenceOhm: 50, velocityMps: 1e8 }), /strictly increasing/)
})
