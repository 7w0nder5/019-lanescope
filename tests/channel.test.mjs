import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LINE_SECTION, validateLineModel, rlgcAt, lineAbcd, shuntAbcd, cascadeAbcd, abcdToS, channelPoint, sweepChannel } from '../src/channel.mjs'

const close = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected)
const complexClose = (actual, expected, tolerance = 1e-12) => {
  close(actual[0], expected[0], tolerance)
  close(actual[1], expected[1], tolerance)
}

test('DC lossless line and zero shunt are exact identity networks', () => {
  const ideal = { ...DEFAULT_LINE_SECTION, rOhmPerM: 0, gSPerM: 0, skinOhmPerMPerSqrtHz: 0, lossTangent: 0 }
  const line = lineAbcd(ideal, 0)
  assert.deepEqual(line, [[1, 0], [0, 0], [0, 0], [1, 0]])
  const emptyShunt = shuntAbcd({ conductanceS: 0, capacitanceF: 0, inductanceH: 0 }, 0)
  assert.deepEqual(emptyShunt, [[1, 0], [0, 0], [0, 0], [1, 0]])
  assert.deepEqual(cascadeAbcd(line, emptyShunt), line)
  const s = abcdToS(line, 50)
  complexClose(s[0], [0, 0])
  complexClose(s[1], [1, 0])
  complexClose(s[2], [1, 0])
  complexClose(s[3], [0, 0])
})

test('broadband RLGC and a loaded segmented line stay reciprocal and finite', () => {
  const section = { ...DEFAULT_LINE_SECTION }
  const low = rlgcAt(section, 1e6)
  const high = rlgcAt(section, 10e9)
  assert.ok(high.rOhmPerM > low.rOhmPerM)
  assert.ok(high.gSPerM > low.gSPerM)
  const model = {
    referenceOhm: 50,
    elements: [
      { kind: 'line', ...section, lengthM: 0.06 },
      { kind: 'series', resistanceOhm: 0.1, inductanceH: 0.4e-9, capacitanceF: 0 },
      { kind: 'shunt', conductanceS: 0, capacitanceF: 0.25e-12, inductanceH: 0 },
      { kind: 'line', ...section, lengthM: 0.04 }
    ]
  }
  const point = channelPoint(model, 8e9)
  assert.ok(point.s.flat().every(Number.isFinite))
  complexClose(point.s[1], point.s[2], 1e-12)
  assert.ok(Math.hypot(...point.s[1]) < 1)
  const sweep = sweepChannel(model, [0, 1e9, 2e9, 4e9])
  assert.equal(sweep.s.length, 4)
  assert.equal(sweep.referenceOhm, 50)
})

test('validation rejects malformed and numerically unsafe networks', () => {
  assert.throws(() => validateLineModel({ referenceOhm: 50, elements: [] }), /non-empty/)
  assert.throws(() => validateLineModel({ referenceOhm: 50, elements: [{ kind: 'line', ...DEFAULT_LINE_SECTION, extra: 1 }] }), /unknown field/)
  assert.throws(() => sweepChannel({ referenceOhm: 50, elements: [{ kind: 'line', ...DEFAULT_LINE_SECTION }] }, [0, 1, 1]), /strictly increasing/)
  const unsafe = { ...DEFAULT_LINE_SECTION, lengthM: 1000, rOhmPerM: 1e8, gSPerM: 1 }
  assert.throws(() => lineAbcd(unsafe, 1e9), /stable ABCD range/)
  assert.throws(() => cascadeAbcd([[1, 0], [0, 0], [0, Number.NaN], [1, 0]], [[1, 0], [0, 0], [0, 0], [1, 0]]), /finite/)
  assert.throws(() => abcdToS([[1, 0], [0, 0], [0, 0]], 50), /four complex/)
  assert.throws(() => channelPoint({ referenceOhm: 50, elements: [{ kind: 'series', resistanceOhm: 0, inductanceH: 0, capacitanceF: 1e-12 }, { kind: 'line', ...DEFAULT_LINE_SECTION }] }, 0), /singular at DC/)
})
