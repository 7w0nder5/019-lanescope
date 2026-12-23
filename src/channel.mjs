const TAU = 2 * Math.PI
const COMPLEX_EPSILON = 1e-24

export const DEFAULT_LINE_SECTION = Object.freeze({
  lengthM: 0.1,
  rOhmPerM: 0.2,
  lHPerM: 400e-9,
  gSPerM: 1e-6,
  cFPerM: 160e-12,
  skinOhmPerMPerSqrtHz: 1e-5,
  lossTangent: 0.002
})

const add = ([ar, ai], [br, bi]) => [ar + br, ai + bi]
const sub = ([ar, ai], [br, bi]) => [ar - br, ai - bi]
const mul = ([ar, ai], [br, bi]) => [ar * br - ai * bi, ar * bi + ai * br]
const scale = ([re, im], value) => [re * value, im * value]
const magnitude = ([re, im]) => Math.hypot(re, im)
const signed = (value, sign) => sign < 0 || Object.is(sign, -0) ? -Math.abs(value) : Math.abs(value)

function divide([ar, ai], [br, bi]) {
  const denominator = br * br + bi * bi
  if (!(denominator > COMPLEX_EPSILON)) throw new RangeError('Singular complex division')
  return [(ar * br + ai * bi) / denominator, (ai * br - ar * bi) / denominator]
}

function squareRoot([re, im]) {
  if (re === 0 && im === 0) return [0, 0]
  const radius = Math.hypot(re, im)
  const real = Math.sqrt(Math.max(0, (radius + re) / 2))
  const imaginary = signed(Math.sqrt(Math.max(0, (radius - re) / 2)), im)
  return [real, imaginary]
}

function hyperbolicCosine([re, im]) {
  return [Math.cosh(re) * Math.cos(im), Math.sinh(re) * Math.sin(im)]
}

function hyperbolicSine([re, im]) {
  return [Math.sinh(re) * Math.cos(im), Math.cosh(re) * Math.sin(im)]
}

function finite(value, name) {
  if (!Number.isFinite(value)) throw new RangeError(name + ' must be finite')
  return value
}

function nonnegative(value, name) {
  finite(value, name)
  if (value < 0) throw new RangeError(name + ' must be nonnegative')
  return value
}

function positive(value, name) {
  finite(value, name)
  if (!(value > 0)) throw new RangeError(name + ' must be positive')
  return value
}

function exactKeys(value, allowed, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError(name + ' must be an object')
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new RangeError(name + ' has unknown field ' + key)
}

function complexPair(value, name) {
  if (!Array.isArray(value) || value.length !== 2) throw new RangeError(name + ' must be a complex pair')
  finite(value[0], name + '[0]')
  finite(value[1], name + '[1]')
  return value
}

function matrix4(value, name) {
  if (!Array.isArray(value) || value.length !== 4) throw new RangeError(name + ' must have four complex entries')
  return value.map((entry, index) => complexPair(entry, name + '[' + index + ']'))
}

function normalizeLine(value, name = 'line') {
  exactKeys(value, ['kind', 'lengthM', 'rOhmPerM', 'lHPerM', 'gSPerM', 'cFPerM',
    'skinOhmPerMPerSqrtHz', 'lossTangent'], name)
  return {
    kind: 'line',
    lengthM: positive(value.lengthM, name + '.lengthM'),
    rOhmPerM: nonnegative(value.rOhmPerM, name + '.rOhmPerM'),
    lHPerM: positive(value.lHPerM, name + '.lHPerM'),
    gSPerM: nonnegative(value.gSPerM, name + '.gSPerM'),
    cFPerM: positive(value.cFPerM, name + '.cFPerM'),
    skinOhmPerMPerSqrtHz: nonnegative(value.skinOhmPerMPerSqrtHz ?? 0, name + '.skinOhmPerMPerSqrtHz'),
    lossTangent: nonnegative(value.lossTangent ?? 0, name + '.lossTangent')
  }
}

function normalizeSeries(value, name) {
  exactKeys(value, ['kind', 'resistanceOhm', 'inductanceH', 'capacitanceF'], name)
  const result = {
    kind: 'series',
    resistanceOhm: nonnegative(value.resistanceOhm ?? 0, name + '.resistanceOhm'),
    inductanceH: nonnegative(value.inductanceH ?? 0, name + '.inductanceH'),
    capacitanceF: nonnegative(value.capacitanceF ?? 0, name + '.capacitanceF')
  }
  if (result.resistanceOhm === 0 && result.inductanceH === 0 && result.capacitanceF === 0)
    throw new RangeError(name + ' must contain an impedance')
  return result
}

function normalizeShunt(value, name) {
  exactKeys(value, ['kind', 'conductanceS', 'capacitanceF', 'inductanceH'], name)
  const result = {
    kind: 'shunt',
    conductanceS: nonnegative(value.conductanceS ?? 0, name + '.conductanceS'),
    capacitanceF: nonnegative(value.capacitanceF ?? 0, name + '.capacitanceF'),
    inductanceH: nonnegative(value.inductanceH ?? 0, name + '.inductanceH')
  }
  return result
}

export function validateLineModel(model) {
  exactKeys(model, ['referenceOhm', 'elements'], 'model')
  const referenceOhm = positive(model.referenceOhm, 'model.referenceOhm')
  if (!Array.isArray(model.elements) || model.elements.length === 0) throw new RangeError('model.elements must be a non-empty array')
  const elements = model.elements.map((element, index) => {
    const name = 'model.elements[' + index + ']'
    if (!element || typeof element !== 'object') throw new RangeError(name + ' must be an object')
    if (element.kind === 'line') return normalizeLine(element, name)
    if (element.kind === 'series') return normalizeSeries(element, name)
    if (element.kind === 'shunt') return normalizeShunt(element, name)
    throw new RangeError(name + '.kind must be line, series or shunt')
  })
  if (!elements.some(element => element.kind === 'line')) throw new RangeError('model requires at least one line element')
  return { referenceOhm, elements }
}

export function rlgcAt(section, frequencyHz) {
  const line = normalizeLine({ kind: 'line', ...section }, 'section')
  nonnegative(frequencyHz, 'frequencyHz')
  const omega = TAU * frequencyHz
  return {
    rOhmPerM: line.rOhmPerM + line.skinOhmPerMPerSqrtHz * Math.sqrt(frequencyHz),
    lHPerM: line.lHPerM,
    gSPerM: line.gSPerM + omega * line.cFPerM * line.lossTangent,
    cFPerM: line.cFPerM
  }
}

export function lineAbcd(section, frequencyHz) {
  const line = normalizeLine({ kind: 'line', ...section }, 'section')
  const values = rlgcAt(line, frequencyHz)
  const omega = TAU * frequencyHz
  const series = [values.rOhmPerM, omega * values.lHPerM]
  const shunt = [values.gSPerM, omega * values.cFPerM]
  const gamma = squareRoot(mul(series, shunt))
  const argument = scale(gamma, line.lengthM)
  if (Math.abs(argument[0]) > 300) throw new RangeError('Line attenuation exceeds the stable ABCD range')
  const sinh = hyperbolicSine(argument)
  let ratio
  if (magnitude(argument) < 1e-7) {
    const squared = mul(argument, argument)
    ratio = add([1, 0], add(scale(squared, 1 / 6), scale(mul(squared, squared), 1 / 120)))
  } else ratio = divide(sinh, argument)
  const diagonal = hyperbolicCosine(argument)
  const matrix = [diagonal, scale(mul(series, ratio), line.lengthM), scale(mul(shunt, ratio), line.lengthM), diagonal]
  if (!matrix.every(value => value.every(Number.isFinite))) throw new RangeError('Line ABCD calculation is not finite')
  return matrix
}

export function seriesAbcd(element, frequencyHz) {
  const item = normalizeSeries({ kind: 'series', ...element }, 'series')
  nonnegative(frequencyHz, 'frequencyHz')
  const omega = TAU * frequencyHz
  let impedance = [item.resistanceOhm, omega * item.inductanceH]
  if (item.capacitanceF > 0) {
    if (omega === 0) throw new RangeError('Series capacitance is singular at DC')
    impedance = add(impedance, [0, -1 / (omega * item.capacitanceF)])
  }
  return [[1, 0], impedance, [0, 0], [1, 0]]
}

export function shuntAbcd(element, frequencyHz) {
  const item = normalizeShunt({ kind: 'shunt', ...element }, 'shunt')
  nonnegative(frequencyHz, 'frequencyHz')
  const omega = TAU * frequencyHz
  let admittance = [item.conductanceS, omega * item.capacitanceF]
  if (item.inductanceH > 0) {
    if (omega === 0) throw new RangeError('Shunt inductance is singular at DC')
    admittance = add(admittance, [0, -1 / (omega * item.inductanceH)])
  }
  return [[1, 0], [0, 0], admittance, [1, 0]]
}

export function cascadeAbcd(left, right) {
  const [a, b, c, d] = matrix4(left, 'left ABCD matrix')
  const [e, f, g, h] = matrix4(right, 'right ABCD matrix')
  return [add(mul(a, e), mul(b, g)), add(mul(a, f), mul(b, h)),
    add(mul(c, e), mul(d, g)), add(mul(c, f), mul(d, h))]
}

export function abcdToS(matrix, referenceOhm) {
  positive(referenceOhm, 'referenceOhm')
  const [a, b, c, d] = matrix4(matrix, 'ABCD matrix')
  const denominator = add(add(a, scale(b, 1 / referenceOhm)), add(scale(c, referenceOhm), d))
  const determinant = sub(mul(a, d), mul(b, c))
  return [
    divide(sub(add(a, scale(b, 1 / referenceOhm)), add(scale(c, referenceOhm), d)), denominator),
    divide([2, 0], denominator),
    divide(scale(determinant, 2), denominator),
    divide(add(sub(scale(b, 1 / referenceOhm), a), sub(d, scale(c, referenceOhm))), denominator)
  ]
}

export function channelPoint(model, frequencyHz) {
  const normalized = validateLineModel(model)
  nonnegative(frequencyHz, 'frequencyHz')
  let matrix = [[1, 0], [0, 0], [0, 0], [1, 0]]
  for (const element of normalized.elements) {
    const next = element.kind === 'line' ? lineAbcd(element, frequencyHz)
      : element.kind === 'series' ? seriesAbcd(element, frequencyHz) : shuntAbcd(element, frequencyHz)
    matrix = cascadeAbcd(matrix, next)
  }
  return { frequencyHz, abcd: matrix, s: abcdToS(matrix, normalized.referenceOhm) }
}

export function sweepChannel(model, frequenciesHz) {
  const normalized = validateLineModel(model)
  if (!Array.isArray(frequenciesHz) && !ArrayBuffer.isView(frequenciesHz)) throw new RangeError('frequenciesHz must be an array')
  if (frequenciesHz.length < 2) throw new RangeError('frequenciesHz requires at least two points')
  const frequencies = Array.from(frequenciesHz, (value, index) => {
    nonnegative(value, 'frequenciesHz[' + index + ']')
    if (index && !(value > frequenciesHz[index - 1])) throw new RangeError('frequenciesHz must be strictly increasing')
    return value
  })
  return {
    ports: 2,
    parameter: 'S',
    referenceOhm: normalized.referenceOhm,
    frequenciesHz: frequencies,
    s: frequencies.map(frequencyHz => channelPoint(normalized, frequencyHz).s)
  }
}
