import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { abcdToSParameters, cascadeSParameterSweeps, deembedFixtures, propagateFixtureUncertainty } from '../../src/fixture.mjs'

const frequenciesHz = Array.from({ length: 129 }, (_, index) => 1e8 + index * 7.5e7)
const python = process.argv[2] ?? 'python'

const add = ([ar, ai], [br, bi]) => [ar + br, ai + bi]
const mul = ([ar, ai], [br, bi]) => [ar * br - ai * bi, ar * bi + ai * br]

function multiply(left, right) {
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
    frequenciesHz,
    s: frequenciesHz.map((frequencyHz, index) => {
      const ratio = frequencyHz / frequenciesHz.at(-1)
      const phase = index * 0.003
      let matrix
      if (kind === 'left') matrix = multiply([[1, 0], [0.6 + ratio * 0.5, phase], [0, 0], [1, 0]],
        [[1, 0], [0, 0], [0.0003 * ratio, 0.0001 * ratio], [1, 0]])
      else if (kind === 'right') matrix = multiply([[1, 0], [0.4 + ratio * 0.3, -phase / 2], [0, 0], [1, 0]],
        [[1, 0], [0, 0], [0.0002 * ratio, -0.00008 * ratio], [1, 0]])
      else matrix = multiply([[1, 0], [2 + ratio * 4, -0.2 * ratio], [0, 0], [1, 0]],
        [[1, 0], [0, 0], [0.001 + 0.001 * ratio, 0.0003 * ratio], [1, 0]])
      return abcdToSParameters(matrix, 50)
    })
  }
}

function maximumError(left, right) {
  let maximum = 0
  for (let row = 0; row < left.length; row++) for (let column = 0; column < 4; column++)
    maximum = Math.max(maximum, Math.hypot(left[row][column][0] - right[row][column][0], left[row][column][1] - right[row][column][1]))
  return maximum
}

const left = makeSweep('left')
const dut = makeSweep('dut')
const right = makeSweep('right')
const measured = cascadeSParameterSweeps([left, dut, right]).sweep
const deembedded = deembedFixtures(measured, left, right)
const processResult = spawnSync(python, ['-B', 'validation/fixture/reference.py'], {
  cwd: process.cwd(),
  input: JSON.stringify({ left, dut, right }),
  encoding: 'utf8',
  windowsHide: true
})
if (processResult.status !== 0) throw new Error('scikit-rf validation failed: ' + processResult.stderr.trim())
const reference = JSON.parse(processResult.stdout)

const offsets = Array.from({ length: 64 }, (_, index) => 2e-5 * Math.sin(index * 1.618033988749895))
const repeats = offsets.map(offset => {
  const sweep = structuredClone(measured)
  for (let row = 0; row < sweep.s.length; row++) {
    sweep.s[row][1][0] += offset
    sweep.s[row][2][1] -= offset * 0.4
  }
  return sweep
})
const uncertainty = propagateFixtureUncertainty(repeats, left, right)

const difficult = structuredClone(left)
difficult.s = frequenciesHz.map(() => abcdToSParameters([[1, 0], [1e6, 0], [0, 0], [1, 0]], 50))
const difficultMeasured = cascadeSParameterSweeps([difficult, dut, right], { conditionLimit: 1e20 }).sweep
const difficultResult = deembedFixtures(difficultMeasured, difficult, right, { conditionLimit: 1e6 })

const summary = {
  command: '<python executable> -B validation/fixture/reference.py',
  python: reference.python,
  scikitRf: reference.scikitRf,
  frequencyPoints: frequenciesHz.length,
  jsToScikitRfCascadeMaximumComplexError: maximumError(measured.s, reference.measured),
  jsDeembedToOriginalMaximumComplexError: maximumError(deembedded.sweep.s, dut.s),
  scikitRfDeembedToOriginalMaximumComplexError: maximumError(reference.recovered, dut.s),
  jsToScikitRfDeembedMaximumComplexError: maximumError(deembedded.sweep.s, reference.recovered),
  repeatMeasurements: repeats.length,
  maximumS21RealStandardDeviation: Math.max(...uncertainty.statistics.map(row => row[1].standardDeviation[0])),
  illConditionedPoints: difficultResult.summary.illConditionedPoints,
  maximumDifficultConditionNumber: difficultResult.summary.maximumConditionNumber,
  difficultStatusCounts: difficultResult.diagnostics.reduce((counts, item) => {
    counts[item.status] = (counts[item.status] ?? 0) + 1
    return counts
  }, {})
}
writeFileSync('validation/fixture/summary.json', JSON.stringify(summary, null, 2) + '\n')
process.stdout.write(JSON.stringify(summary, null, 2) + '\n')
