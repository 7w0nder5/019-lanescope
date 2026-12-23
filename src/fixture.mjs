const COMPLEX_FLOOR = 1e-300

export const DEFAULT_FIXTURE_OPTIONS = Object.freeze({
  transmissionFloor: 1e-12,
  determinantFloor: 1e-12,
  conditionLimit: 1e10,
  minFrequencyHz: 0,
  maxFrequencyHz: Number.MAX_VALUE
})

const add = ([ar, ai], [br, bi]) => [ar + br, ai + bi]
const sub = ([ar, ai], [br, bi]) => [ar - br, ai - bi]
const mul = ([ar, ai], [br, bi]) => [ar * br - ai * bi, ar * bi + ai * br]
const scale = ([re, im], value) => [re * value, im * value]
const magnitude = ([re, im]) => Math.hypot(re, im)

function divide([ar, ai], [br, bi], floor, name) {
  const denominator = br * br + bi * bi
  if (!(Math.sqrt(denominator) >= floor)) throw new RangeError(name + ' is singular')
  return [(ar * br + ai * bi) / denominator, (ai * br - ar * bi) / denominator]
}

function finite(value, name) {
  if (!Number.isFinite(value)) throw new RangeError(name + ' must be finite')
  return value
}

function positive(value, name) {
  finite(value, name)
  if (!(value > 0)) throw new RangeError(name + ' must be positive')
  return value
}

function nonnegative(value, name) {
  finite(value, name)
  if (value < 0) throw new RangeError(name + ' must be nonnegative')
  return value
}

function exactKeys(value, allowed, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError(name + ' must be an object')
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new RangeError(name + ' has unknown field ' + key)
}

function complexPair(value, name) {
  if (!Array.isArray(value) || value.length !== 2) throw new RangeError(name + ' must be a complex pair')
  return [finite(value[0], name + '[0]'), finite(value[1], name + '[1]')]
}

function matrix4(value, name) {
  if (!Array.isArray(value) || value.length !== 4) throw new RangeError(name + ' must contain four complex entries')
  return value.map((entry, index) => complexPair(entry, name + '[' + index + ']'))
}

function normalizeOptions(options) {
  exactKeys(options, ['transmissionFloor', 'determinantFloor', 'conditionLimit', 'minFrequencyHz', 'maxFrequencyHz'], 'options')
  const normalized = {
    transmissionFloor: positive(options.transmissionFloor ?? DEFAULT_FIXTURE_OPTIONS.transmissionFloor, 'options.transmissionFloor'),
    determinantFloor: positive(options.determinantFloor ?? DEFAULT_FIXTURE_OPTIONS.determinantFloor, 'options.determinantFloor'),
    conditionLimit: positive(options.conditionLimit ?? DEFAULT_FIXTURE_OPTIONS.conditionLimit, 'options.conditionLimit'),
    minFrequencyHz: nonnegative(options.minFrequencyHz ?? DEFAULT_FIXTURE_OPTIONS.minFrequencyHz, 'options.minFrequencyHz'),
    maxFrequencyHz: positive(options.maxFrequencyHz ?? DEFAULT_FIXTURE_OPTIONS.maxFrequencyHz, 'options.maxFrequencyHz')
  }
  if (normalized.maxFrequencyHz < normalized.minFrequencyHz) throw new RangeError('options.maxFrequencyHz must not be below options.minFrequencyHz')
  return normalized
}

export function validateSParameterSweep(sweep) {
  exactKeys(sweep, ['ports', 'parameter', 'referenceOhm', 'frequenciesHz', 's'], 'sweep')
  if (sweep.ports !== 2) throw new RangeError('sweep.ports must be 2')
  if (sweep.parameter !== 'S') throw new RangeError("sweep.parameter must be 'S'")
  const referenceOhm = positive(sweep.referenceOhm, 'sweep.referenceOhm')
  if ((!Array.isArray(sweep.frequenciesHz) && !ArrayBuffer.isView(sweep.frequenciesHz)) || sweep.frequenciesHz.length < 2)
    throw new RangeError('sweep.frequenciesHz requires at least two points')
  if (!Array.isArray(sweep.s) || sweep.s.length !== sweep.frequenciesHz.length)
    throw new RangeError('sweep.s must match sweep.frequenciesHz')
  const frequenciesHz = Array.from(sweep.frequenciesHz, (value, index) => {
    nonnegative(value, 'sweep.frequenciesHz[' + index + ']')
    if (index && !(value > sweep.frequenciesHz[index - 1])) throw new RangeError('sweep.frequenciesHz must be strictly increasing')
    return value
  })
  const s = sweep.s.map((row, rowIndex) => matrix4(row, 'sweep.s[' + rowIndex + ']'))
  return { ports: 2, parameter: 'S', referenceOhm, frequenciesHz, s }
}

function matrixMultiply(left, right) {
  const [a, b, c, d] = left
  const [e, f, g, h] = right
  return [add(mul(a, e), mul(b, g)), add(mul(a, f), mul(b, h)),
    add(mul(c, e), mul(d, g)), add(mul(c, f), mul(d, h))]
}

function determinant(matrix) {
  return sub(mul(matrix[0], matrix[3]), mul(matrix[1], matrix[2]))
}

function matrixInverse(matrix, options, name) {
  const det = determinant(matrix)
  if (magnitude(det) < options.determinantFloor) throw new RangeError(name + ' determinant is singular')
  return [divide(matrix[3], det, options.determinantFloor, name + ' determinant'),
    divide(scale(matrix[1], -1), det, options.determinantFloor, name + ' determinant'),
    divide(scale(matrix[2], -1), det, options.determinantFloor, name + ' determinant'),
    divide(matrix[0], det, options.determinantFloor, name + ' determinant')]
}

function matrixCondition(matrix, options, referenceOhm) {
  const normalized = [matrix[0], scale(matrix[1], 1 / referenceOhm), scale(matrix[2], referenceOhm), matrix[3]]
  const direct = Math.sqrt(normalized.reduce((sum, value) => sum + magnitude(value) ** 2, 0))
  const inverse = matrixInverse(normalized, options, 'normalized ABCD matrix')
  const inverseNorm = Math.sqrt(inverse.reduce((sum, value) => sum + magnitude(value) ** 2, 0))
  return Math.max(COMPLEX_FLOOR, direct * inverseNorm)
}

export function sParametersToAbcd(sParameters, referenceOhm, options = {}) {
  const values = matrix4(sParameters, 'sParameters')
  const impedance = positive(referenceOhm, 'referenceOhm')
  const normalized = normalizeOptions(options)
  const [s11, s21, s12, s22] = values
  if (magnitude(s21) < normalized.transmissionFloor) throw new RangeError('S21 is below options.transmissionFloor')
  const one = [1, 0]
  const twoS21 = scale(s21, 2)
  return [
    divide(add(mul(add(one, s11), sub(one, s22)), mul(s12, s21)), twoS21, normalized.transmissionFloor, 'S21'),
    scale(divide(sub(mul(add(one, s11), add(one, s22)), mul(s12, s21)), twoS21, normalized.transmissionFloor, 'S21'), impedance),
    scale(divide(sub(mul(sub(one, s11), sub(one, s22)), mul(s12, s21)), twoS21, normalized.transmissionFloor, 'S21'), 1 / impedance),
    divide(add(mul(sub(one, s11), add(one, s22)), mul(s12, s21)), twoS21, normalized.transmissionFloor, 'S21')
  ]
}

export function abcdToSParameters(matrix, referenceOhm, options = {}) {
  const [a, b, c, d] = matrix4(matrix, 'matrix')
  const impedance = positive(referenceOhm, 'referenceOhm')
  const normalized = normalizeOptions(options)
  const denominator = add(add(a, scale(b, 1 / impedance)), add(scale(c, impedance), d))
  if (magnitude(denominator) < normalized.determinantFloor) throw new RangeError('ABCD to S denominator is singular')
  const det = sub(mul(a, d), mul(b, c))
  return [
    divide(sub(add(a, scale(b, 1 / impedance)), add(scale(c, impedance), d)), denominator, normalized.determinantFloor, 'ABCD to S denominator'),
    divide([2, 0], denominator, normalized.determinantFloor, 'ABCD to S denominator'),
    divide(scale(det, 2), denominator, normalized.determinantFloor, 'ABCD to S denominator'),
    divide(add(sub(scale(b, 1 / impedance), a), sub(d, scale(c, impedance))), denominator, normalized.determinantFloor, 'ABCD to S denominator')
  ]
}

function assertAligned(sweeps) {
  const first = sweeps[0]
  for (let sweepIndex = 1; sweepIndex < sweeps.length; sweepIndex++) {
    const sweep = sweeps[sweepIndex]
    if (sweep.referenceOhm !== first.referenceOhm) throw new RangeError('All sweeps must have the same referenceOhm')
    if (sweep.frequenciesHz.length !== first.frequenciesHz.length) throw new RangeError('All sweeps must have identical frequenciesHz')
    for (let index = 0; index < first.frequenciesHz.length; index++)
      if (sweep.frequenciesHz[index] !== first.frequenciesHz[index]) throw new RangeError('All sweeps must have identical frequenciesHz')
  }
}

function pointAnalysis(matrices, transmissions, frequencyHz, index, options, stages, referenceOhm) {
  if (frequencyHz < options.minFrequencyHz || frequencyHz > options.maxFrequencyHz) return {
    index, frequencyHz, status: 'out-of-band', stage: 'band', transmissionMagnitude: Math.min(...transmissions),
    determinantMagnitude: Math.min(...matrices.map(matrix => magnitude(determinant(matrix)))), conditionNumber: 0,
    messages: ['frequency is outside the requested band']
  }
  let worst = { conditionNumber: -1, determinantMagnitude: Number.MAX_VALUE, transmissionMagnitude: Number.MAX_VALUE, stage: stages[0] }
  for (let matrixIndex = 0; matrixIndex < matrices.length; matrixIndex++) {
    const determinantMagnitude = magnitude(determinant(matrices[matrixIndex]))
    const transmissionMagnitude = transmissions[matrixIndex]
    if (transmissionMagnitude < options.transmissionFloor || determinantMagnitude < options.determinantFloor) return {
      index, frequencyHz, status: 'singular', stage: stages[matrixIndex], transmissionMagnitude, determinantMagnitude,
      conditionNumber: Number.MAX_VALUE, messages: ['network cannot be inverted at this frequency']
    }
    let conditionNumber
    try {
      conditionNumber = matrixCondition(matrices[matrixIndex], options, referenceOhm)
    } catch {
      return { index, frequencyHz, status: 'singular', stage: stages[matrixIndex], transmissionMagnitude, determinantMagnitude,
        conditionNumber: Number.MAX_VALUE, messages: ['network matrix is singular at this frequency'] }
    }
    if (conditionNumber > worst.conditionNumber) worst = { conditionNumber, determinantMagnitude, transmissionMagnitude, stage: stages[matrixIndex] }
  }
  const ill = worst.conditionNumber > options.conditionLimit
  return { index, frequencyHz, status: ill ? 'ill-conditioned' : 'ok', stage: worst.stage,
    transmissionMagnitude: worst.transmissionMagnitude, determinantMagnitude: worst.determinantMagnitude,
    conditionNumber: worst.conditionNumber, messages: ill ? ['conditionNumber exceeds options.conditionLimit'] : [] }
}

function makeSweep(referenceOhm, frequenciesHz, s) {
  return { ports: 2, parameter: 'S', referenceOhm, frequenciesHz, s }
}

function summarize(diagnostics) {
  const conditions = diagnostics.filter(item => item.status !== 'singular').map(item => item.conditionNumber)
  return {
    totalPoints: diagnostics.length,
    validPoints: diagnostics.filter(item => item.status === 'ok' || item.status === 'ill-conditioned').length,
    outOfBandPoints: diagnostics.filter(item => item.status === 'out-of-band').length,
    illConditionedPoints: diagnostics.filter(item => item.status === 'ill-conditioned').length,
    singularPoints: diagnostics.filter(item => item.status === 'singular').length,
    maximumConditionNumber: conditions.length ? Math.max(...conditions) : Number.MAX_VALUE
  }
}

function ensureEnoughPoints(rows, diagnostics) {
  if (rows.length < 2) {
    const error = new RangeError('At least two valid frequency points are required')
    error.diagnostics = diagnostics
    throw error
  }
}

function singularDiagnostic(index, frequencyHz, stage, transmissions, message) {
  return { index, frequencyHz, status: 'singular', stage, transmissionMagnitude: Math.min(...transmissions),
    determinantMagnitude: 0, conditionNumber: Number.MAX_VALUE, messages: [message] }
}

export function cascadeSParameterSweeps(sweeps, options = {}) {
  if (!Array.isArray(sweeps) || sweeps.length === 0) throw new RangeError('sweeps must be a non-empty array')
  const normalizedSweeps = sweeps.map(validateSParameterSweep)
  assertAligned(normalizedSweeps)
  const normalizedOptions = normalizeOptions(options)
  const frequenciesHz = []
  const s = []
  const diagnostics = []
  const stages = normalizedSweeps.map((_, index) => 'sweeps[' + index + ']')
  for (let index = 0; index < normalizedSweeps[0].frequenciesHz.length; index++) {
    const frequencyHz = normalizedSweeps[0].frequenciesHz[index]
    const matrices = []
    const transmissions = []
    let failedStage = -1
    for (const sweep of normalizedSweeps) {
      transmissions.push(magnitude(sweep.s[index][1]))
      try { matrices.push(sParametersToAbcd(sweep.s[index], sweep.referenceOhm, normalizedOptions)) }
      catch { failedStage = matrices.length; break }
    }
    const analysis = failedStage >= 0 ? singularDiagnostic(index, frequencyHz, stages[failedStage], transmissions, 'S21 is below options.transmissionFloor')
      : pointAnalysis(matrices, transmissions, frequencyHz, index, normalizedOptions, stages, normalizedSweeps[0].referenceOhm)
    diagnostics.push(analysis)
    if (analysis.status === 'out-of-band' || analysis.status === 'singular') continue
    let combined = [[1, 0], [0, 0], [0, 0], [1, 0]]
    for (const matrix of matrices) combined = matrixMultiply(combined, matrix)
    frequenciesHz.push(frequencyHz)
    s.push(abcdToSParameters(combined, normalizedSweeps[0].referenceOhm, normalizedOptions))
  }
  ensureEnoughPoints(s, diagnostics)
  return { sweep: makeSweep(normalizedSweeps[0].referenceOhm, frequenciesHz, s), diagnostics }
}

export function deembedFixtures(measured, leftFixture, rightFixture, options = {}) {
  const sweeps = [leftFixture, measured, rightFixture].map(validateSParameterSweep)
  assertAligned(sweeps)
  const [left, total, right] = sweeps
  const normalizedOptions = normalizeOptions(options)
  const frequenciesHz = []
  const s = []
  const diagnostics = []
  for (let index = 0; index < total.frequenciesHz.length; index++) {
    const frequencyHz = total.frequenciesHz[index]
    const rows = [left.s[index], total.s[index], right.s[index]]
    const transmissions = rows.map(row => magnitude(row[1]))
    let matrices
    try { matrices = rows.map(row => sParametersToAbcd(row, total.referenceOhm, normalizedOptions)) }
    catch {
      const failed = transmissions.findIndex(value => value < normalizedOptions.transmissionFloor)
      diagnostics.push(singularDiagnostic(index, frequencyHz, ['leftFixture', 'measured', 'rightFixture'][Math.max(0, failed)], transmissions, 'S21 is below options.transmissionFloor'))
      continue
    }
    const analysis = pointAnalysis(matrices, transmissions, frequencyHz, index, normalizedOptions, ['leftFixture', 'measured', 'rightFixture'], total.referenceOhm)
    if (analysis.status !== 'out-of-band' && analysis.status !== 'singular') {
      try {
        const dut = matrixMultiply(matrixMultiply(matrixInverse(matrices[0], normalizedOptions, 'leftFixture'), matrices[1]),
          matrixInverse(matrices[2], normalizedOptions, 'rightFixture'))
        const dutCondition = matrixCondition(dut, normalizedOptions, total.referenceOhm)
        if (dutCondition > analysis.conditionNumber) {
          analysis.stage = 'dut'
          analysis.conditionNumber = dutCondition
          analysis.status = dutCondition > normalizedOptions.conditionLimit ? 'ill-conditioned' : analysis.status
          analysis.messages = analysis.status === 'ill-conditioned' ? ['conditionNumber exceeds options.conditionLimit'] : []
        }
        const dutSParameters = abcdToSParameters(dut, total.referenceOhm, normalizedOptions)
        frequenciesHz.push(frequencyHz)
        s.push(dutSParameters)
      } catch {
        analysis.status = 'singular'
        analysis.stage = 'dut'
        analysis.conditionNumber = Number.MAX_VALUE
        analysis.messages = ['deembedded network is singular at this frequency']
      }
    }
    diagnostics.push(analysis)
  }
  ensureEnoughPoints(s, diagnostics)
  return { sweep: makeSweep(total.referenceOhm, frequenciesHz, s), diagnostics, summary: summarize(diagnostics) }
}

export function recascadeFixtures(leftFixture, dut, rightFixture, options = {}) {
  return cascadeSParameterSweeps([leftFixture, dut, rightFixture], options)
}

function componentStatistics(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)
  const standardDeviation = Math.sqrt(Math.max(0, variance))
  const standardUncertainty = standardDeviation / Math.sqrt(values.length)
  return { mean, standardDeviation, standardUncertainty, confidence95: 1.96 * standardUncertainty }
}

export function propagateFixtureUncertainty(measuredSweeps, leftFixture, rightFixture, options = {}) {
  if (!Array.isArray(measuredSweeps) || measuredSweeps.length < 2) throw new RangeError('measuredSweeps requires at least two repeated measurements')
  const results = measuredSweeps.map(sweep => deembedFixtures(sweep, leftFixture, rightFixture, options))
  const resultSweeps = results.map(result => result.sweep)
  assertAligned(resultSweeps)
  const meanS = []
  const statistics = []
  for (let frequencyIndex = 0; frequencyIndex < resultSweeps[0].frequenciesHz.length; frequencyIndex++) {
    const meanRow = []
    const statisticRow = []
    for (let sIndex = 0; sIndex < 4; sIndex++) {
      const real = componentStatistics(resultSweeps.map(sweep => sweep.s[frequencyIndex][sIndex][0]))
      const imaginary = componentStatistics(resultSweeps.map(sweep => sweep.s[frequencyIndex][sIndex][1]))
      meanRow.push([real.mean, imaginary.mean])
      statisticRow.push({ mean: [real.mean, imaginary.mean],
        standardDeviation: [real.standardDeviation, imaginary.standardDeviation],
        standardUncertainty: [real.standardUncertainty, imaginary.standardUncertainty],
        confidence95: [real.confidence95, imaginary.confidence95] })
    }
    meanS.push(meanRow)
    statistics.push(statisticRow)
  }
  const diagnostics = results[0].diagnostics.map((item, index) => results.map(result => result.diagnostics[index])
    .reduce((worst, entry) => entry.conditionNumber > worst.conditionNumber ? entry : worst))
  return { mean: makeSweep(resultSweeps[0].referenceOhm, resultSweeps[0].frequenciesHz.slice(), meanS), statistics,
    sampleCount: resultSweeps.length, degreesOfFreedom: resultSweeps.length - 1, diagnostics }
}
