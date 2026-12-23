import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FIXTURE_OPTIONS, validateSParameterSweep, sParametersToAbcd, abcdToSParameters, cascadeSParameterSweeps, deembedFixtures, recascadeFixtures, propagateFixtureUncertainty } from '../src/fixture.mjs'

const FREQUENCIES = [1e9, 2e9, 3e9, 4e9]
const close = (actual, expected, tolerance = 1e-10) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected)
const complexClose = (actual, expected, tolerance = 1e-10) => {
  close(actual[0], expected[0], tolerance)
  close(actual[1], expected[1], tolerance)
}
const sweepClose = (actual, expected, tolerance = 1e-10) => {
  assert.deepEqual(actual.frequenciesHz, expected.frequenciesHz)
  assert.equal(actual.referenceOhm, expected.referenceOhm)
  for (let row = 0; row < actual.s.length; row++) for (let column = 0; column < 4; column++)
    complexClose(actual.s[row][column], expected.s[row][column], tolerance)
}

function matrixMultiply(left, right) {
  const add = ([ar, ai], [br, bi]) => [ar + br, ai + bi]
  const mul = ([ar, ai], [br, bi]) => [ar * br - ai * bi, ar * bi + ai * br]
  const [a, b, c, d] = left
  const [e, f, g, h] = right
  return [add(mul(a, e), mul(b, g)), add(mul(a, f), mul(b, h)),
    add(mul(c, e), mul(d, g)), add(mul(c, f), mul(d, h))]
}

function makeSweep(kind) {
  return {
    ports: 2,
    parameter: 'S',
    referenceOhm: 50,
    frequenciesHz: FREQUENCIES.slice(),
    s: FREQUENCIES.map((frequencyHz, index) => {
      const factor = 1 + index * 0.1
      let matrix
      if (kind === 'left') matrix = [[1, 0], [0.8 * factor, 0.25 * factor], [0, 0], [1, 0]]
      else if (kind === 'right') matrix = [[1, 0], [0, 0], [0.001 * factor, 0.0002 * factor], [1, 0]]
      else matrix = matrixMultiply([[1, 0], [3 * factor, -0.5 * factor], [0, 0], [1, 0]],
        [[1, 0], [0, 0], [0.002 * factor, 0.0004 * factor], [1, 0]])
      assert.ok(frequencyHz > 0)
      return abcdToSParameters(matrix, 50)
    })
  }
}

function sweepFromMatrices(matrices) {
  return { ports: 2, parameter: 'S', referenceOhm: 50, frequenciesHz: FREQUENCIES.slice(),
    s: matrices.map(matrix => abcdToSParameters(matrix, 50)) }
}

test('S and ABCD conversion round trips nonreciprocal complex data', () => {
  const s = [[0.12, -0.03], [0.78, -0.11], [0.74, -0.09], [0.08, 0.02]]
  const abcd = sParametersToAbcd(s, 50)
  const recovered = abcdToSParameters(abcd, 50)
  for (let index = 0; index < 4; index++) complexClose(recovered[index], s[index], 2e-15)
  assert.equal(DEFAULT_FIXTURE_OPTIONS.transmissionFloor, 1e-12)
})

test('known fixtures deembed and recascade across the channel sweep boundary', () => {
  const left = makeSweep('left')
  const dut = makeSweep('dut')
  const right = makeSweep('right')
  const measured = cascadeSParameterSweeps([left, dut, right]).sweep
  const result = deembedFixtures(measured, left, right)
  sweepClose(result.sweep, dut, 3e-14)
  assert.deepEqual(result.summary, {
    totalPoints: 4,
    validPoints: 4,
    outOfBandPoints: 0,
    illConditionedPoints: 0,
    singularPoints: 0,
    maximumConditionNumber: result.summary.maximumConditionNumber
  })
  assert.ok(result.diagnostics.every(item => item.status === 'ok'))
  const recascaded = recascadeFixtures(left, result.sweep, right).sweep
  sweepClose(recascaded, measured, 3e-14)
})

test('band limiting, singular transmission and ill conditioning are explicit', () => {
  const left = makeSweep('left')
  const dut = makeSweep('dut')
  const right = makeSweep('right')
  const measured = cascadeSParameterSweeps([left, dut, right]).sweep
  const band = deembedFixtures(measured, left, right, { minFrequencyHz: 2e9, maxFrequencyHz: 3e9 })
  assert.deepEqual(band.sweep.frequenciesHz, [2e9, 3e9])
  assert.deepEqual(band.diagnostics.map(item => item.status), ['out-of-band', 'ok', 'ok', 'out-of-band'])

  const singular = structuredClone(left)
  singular.s[1][1] = [0, 0]
  const omitted = deembedFixtures(measured, singular, right)
  assert.deepEqual(omitted.sweep.frequenciesHz, [1e9, 3e9, 4e9])
  assert.equal(omitted.diagnostics[1].status, 'singular')
  assert.equal(omitted.diagnostics[1].stage, 'leftFixture')

  const difficult = structuredClone(left)
  difficult.s = FREQUENCIES.map(() => abcdToSParameters([[1, 0], [1e6, 0], [0, 0], [1, 0]], 50))
  const difficultMeasured = cascadeSParameterSweeps([difficult, dut, right], { conditionLimit: 1e20 }).sweep
  const diagnosed = deembedFixtures(difficultMeasured, difficult, right, { conditionLimit: 1e6 })
  assert.ok(diagnosed.diagnostics.every(item => item.status === 'ill-conditioned'))
  assert.ok(diagnosed.summary.maximumConditionNumber > 1e6)
})

test('ABCD to S failure omits frequency and row atomically', () => {
  const leftMatrix = [[1, 0], [10, 0], [0, 0], [1, 0]]
  const rightMatrix = [[1, 0], [0, 0], [0, 0], [1, 0]]
  const singularDut = [[1, 0], [0, 0], [0, 0], [-1, 0]]
  const validDut = [[1, 0], [2, 0], [0, 0], [1, 0]]
  const left = sweepFromMatrices(FREQUENCIES.map(() => leftMatrix))
  const right = sweepFromMatrices(FREQUENCIES.map(() => rightMatrix))
  const measured = sweepFromMatrices([singularDut, singularDut, validDut, validDut]
    .map(matrix => matrixMultiply(leftMatrix, matrix)))
  const result = deembedFixtures(measured, left, right)
  assert.deepEqual(result.sweep.frequenciesHz, [3e9, 4e9])
  assert.equal(result.sweep.s.length, 2)
  assert.deepEqual(result.diagnostics.map(item => item.status), ['singular', 'singular', 'ok', 'ok'])
  const allSingularMeasured = { ...measured, frequenciesHz: measured.frequenciesHz.slice(0, 2), s: measured.s.slice(0, 2) }
  const allSingularLeft = { ...left, frequenciesHz: left.frequenciesHz.slice(0, 2), s: left.s.slice(0, 2) }
  const allSingularRight = { ...right, frequenciesHz: right.frequenciesHz.slice(0, 2), s: right.s.slice(0, 2) }
  assert.throws(() => deembedFixtures(allSingularMeasured, allSingularLeft, allSingularRight), error => {
    assert.deepEqual(error.diagnostics.map(item => item.status), ['singular', 'singular'])
    return /At least two valid/.test(error.message)
  })
})

test('repeat noise propagates to component uncertainty deterministically', () => {
  const left = makeSweep('left')
  const dut = makeSweep('dut')
  const right = makeSweep('right')
  const measured = cascadeSParameterSweeps([left, dut, right]).sweep
  const offsets = [-2e-5, -1e-5, 1e-5, 2e-5]
  const repeats = offsets.map(offset => {
    const sweep = structuredClone(measured)
    for (let row = 0; row < sweep.s.length; row++) {
      sweep.s[row][1][0] += offset
      sweep.s[row][2][1] -= offset / 2
    }
    return sweep
  })
  const first = propagateFixtureUncertainty(repeats, left, right)
  const second = propagateFixtureUncertainty(repeats, left, right)
  assert.deepEqual(first, second)
  assert.equal(first.sampleCount, 4)
  assert.equal(first.degreesOfFreedom, 3)
  const statistic = first.statistics[0][1]
  assert.ok(statistic.standardDeviation[0] > 0)
  close(statistic.confidence95[0], 1.96 * statistic.standardDeviation[0] / 2, 1e-18)
})

test('uncertainty result grid maps to original diagnostics by frequency and index', () => {
  const left = makeSweep('left')
  const dut = makeSweep('dut')
  const right = makeSweep('right')
  const measured = cascadeSParameterSweeps([left, dut, right]).sweep
  const singularLeft = structuredClone(left)
  singularLeft.s[1][1] = [0, 0]
  const result = propagateFixtureUncertainty([measured, structuredClone(measured)], singularLeft, right,
    { minFrequencyHz: 2e9, maxFrequencyHz: 4e9 })
  assert.deepEqual(result.mean.frequenciesHz, [3e9, 4e9])
  assert.equal(result.statistics.length, 2)
  assert.deepEqual(result.diagnostics.map(item => item.status), ['out-of-band', 'singular', 'ok', 'ok'])
  assert.equal(result.diagnostics[2].index, 2)
  assert.equal(result.diagnostics[2].frequencyHz, result.mean.frequenciesHz[0])
  assert.equal(result.diagnostics[3].index, 3)
  assert.equal(result.diagnostics[3].frequencyHz, result.mean.frequenciesHz[1])
})

test('malformed sweeps and mismatched calibration grids fail before computation', () => {
  const left = makeSweep('left')
  const dut = makeSweep('dut')
  const right = makeSweep('right')
  const measured = cascadeSParameterSweeps([left, dut, right]).sweep
  assert.throws(() => validateSParameterSweep({ ...left, extra: true }), /unknown field/)
  assert.throws(() => validateSParameterSweep({ ...left, s: left.s.slice(0, 2) }), /must match/)
  assert.throws(() => sParametersToAbcd([[0, 0], [0, 0], [0, 0], [0, 0]], 50), /S21/)
  const shifted = structuredClone(right)
  shifted.frequenciesHz[1] += 1
  assert.throws(() => deembedFixtures(measured, left, shifted), /identical frequenciesHz/)
  const wrongReference = structuredClone(right)
  wrongReference.referenceOhm = 75
  assert.throws(() => deembedFixtures(measured, left, wrongReference), /same referenceOhm/)
  const nonfinite = structuredClone(left)
  nonfinite.s[0][0][0] = Number.NaN
  assert.throws(() => validateSParameterSweep(nonfinite), /finite/)
  assert.throws(() => deembedFixtures(measured, left, right, { tolerance: 1 }), /unknown field/)
  assert.throws(() => deembedFixtures(measured, left, right, { maxFrequencyHz: 1 }), error => {
    assert.equal(error.diagnostics.length, 4)
    return /At least two valid/.test(error.message)
  })
  assert.throws(() => propagateFixtureUncertainty([measured], left, right), /at least two/)
})
