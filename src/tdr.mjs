import { channelPoint, sweepChannel } from './channel.mjs'

const TAU = 2 * Math.PI
const CHANNEL_INDEX = Object.freeze({ S11: 0, S21: 1, S12: 2, S22: 3 })
const LINE_FIELDS = Object.freeze(['lengthM', 'rOhmPerM', 'lHPerM', 'gSPerM', 'cFPerM',
  'skinOhmPerMPerSqrtHz', 'lossTangent'])
const MAX_ONE_SIDED_POINTS = 2049

export const TDR_WINDOWS = Object.freeze(['rect', 'hann', 'blackman'])

function exactKeys(value, allowed, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError(name + ' must be an object')
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new RangeError(name + ' has unknown field ' + key)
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

function validateSweep(sweep) {
  exactKeys(sweep, ['ports', 'parameter', 'referenceOhm', 'frequenciesHz', 's'], 'sweep')
  if (sweep.ports !== 2 || sweep.parameter !== 'S') throw new RangeError('sweep must contain two-port S parameters')
  positive(sweep.referenceOhm, 'sweep.referenceOhm')
  if (!Array.isArray(sweep.frequenciesHz) || sweep.frequenciesHz.length < 3) throw new RangeError('sweep requires at least three frequencies')
  if (sweep.frequenciesHz.length > MAX_ONE_SIDED_POINTS) throw new RangeError('sweep exceeds the 2049-point browser inverse DFT limit')
  if (!Array.isArray(sweep.s) || sweep.s.length !== sweep.frequenciesHz.length) throw new RangeError('sweep.s length mismatch')
  if (sweep.frequenciesHz[0] !== 0) throw new RangeError('sweep must start at DC')
  const spacing = sweep.frequenciesHz[1]
  positive(spacing, 'frequency spacing')
  for (let index = 0; index < sweep.frequenciesHz.length; index++) {
    const frequency = nonnegative(sweep.frequenciesHz[index], 'frequency[' + index + ']')
    if (Math.abs(frequency - index * spacing) > Math.max(1e-6, spacing * 1e-10))
      throw new RangeError('sweep frequencies must be uniformly spaced from DC')
    const row = sweep.s[index]
    if (!Array.isArray(row) || row.length !== 4) throw new RangeError('sweep.s[' + index + '] must contain four channels')
    for (const value of row) {
      if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite))
        throw new RangeError('S parameters must be finite complex pairs')
    }
  }
  return spacing
}

function taper(kind, index, last) {
  if (kind === 'rect') return 1
  const x = index / last
  if (kind === 'hann') return 0.5 * (1 + Math.cos(Math.PI * x))
  return 0.42 + 0.5 * Math.cos(Math.PI * x) + 0.08 * Math.cos(TAU * x)
}

function response(sweep, channel, window, riseTimeS) {
  const spacing = validateSweep(sweep)
  if (!(channel in CHANNEL_INDEX)) throw new RangeError('channel must be S11, S21, S12 or S22')
  if (!TDR_WINDOWS.includes(window)) throw new RangeError('window must be rect, hann or blackman')
  nonnegative(riseTimeS, 'riseTimeS')
  const positiveCount = sweep.frequenciesHz.length
  const size = 2 * (positiveCount - 1)
  const real = new Float64Array(size)
  const imaginary = new Float64Array(size)
  const sigma = riseTimeS / 2.5631031311
  const selected = CHANNEL_INDEX[channel]
  for (let index = 0; index < positiveCount; index++) {
    const frequency = sweep.frequenciesHz[index]
    const lowpass = sigma === 0 ? 1 : Math.exp(-0.5 * (TAU * frequency * sigma) ** 2)
    const weight = taper(window, index, positiveCount - 1) * lowpass
    real[index] = sweep.s[index][selected][0] * weight
    imaginary[index] = sweep.s[index][selected][1] * weight
    if (index > 0 && index < positiveCount - 1) {
      real[size - index] = real[index]
      imaginary[size - index] = -imaginary[index]
    }
  }
  const values = new Float64Array(size)
  for (let time = 0; time < size; time++) {
    let sum = 0
    for (let bin = 0; bin < size; bin++) {
      const angle = TAU * bin * time / size
      sum += real[bin] * Math.cos(angle) - imaginary[bin] * Math.sin(angle)
    }
    values[time] = sum / size
  }
  return { sampleIntervalS: 1 / (size * spacing), values }
}

function peakOf(values, sampleIntervalS) {
  let index = 0
  for (let i = 1; i < values.length; i++) if (Math.abs(values[i]) > Math.abs(values[index])) index = i
  return { index, timeS: index * sampleIntervalS, value: values[index], absolute: Math.abs(values[index]) }
}

export function impulseResponse(sweep, options = {}) {
  exactKeys(options, ['channel', 'window', 'riseTimeS'], 'options')
  const channel = options.channel ?? 'S21'
  const window = options.window ?? 'hann'
  const riseTimeS = options.riseTimeS ?? 0
  const result = response(sweep, channel, window, riseTimeS)
  const timeS = Array.from(result.values, (_, index) => index * result.sampleIntervalS)
  const values = Array.from(result.values)
  return { channel, sampleIntervalS: result.sampleIntervalS, timeS, response: values, peak: peakOf(values, result.sampleIntervalS) }
}

export function tdrTrace(sweep, options = {}) {
  exactKeys(options, ['window', 'riseTimeS', 'referenceOhm', 'velocityMps'], 'options')
  const window = options.window ?? 'hann'
  const riseTimeS = options.riseTimeS ?? 0
  const referenceOhm = positive(options.referenceOhm ?? sweep.referenceOhm, 'referenceOhm')
  const velocityMps = options.velocityMps == null ? null : positive(options.velocityMps, 'velocityMps')
  const impulse = response(sweep, 'S11', window, riseTimeS)
  const timeS = new Array(impulse.values.length)
  const reflection = new Array(impulse.values.length)
  const impedanceOhm = new Array(impulse.values.length)
  const distanceM = velocityMps == null ? null : new Array(impulse.values.length)
  let cumulative = 0
  for (let index = 0; index < impulse.values.length; index++) {
    cumulative += impulse.values[index]
    const denominator = 1 - cumulative
    timeS[index] = index * impulse.sampleIntervalS
    reflection[index] = cumulative
    impedanceOhm[index] = Math.abs(denominator) < 1e-12
      ? (1 + cumulative < 0 || Object.is(1 + cumulative, -0) ? -Infinity : Infinity)
      : referenceOhm * (1 + cumulative) / denominator
    if (distanceM) distanceM[index] = timeS[index] * velocityMps / 2
  }
  return { sampleIntervalS: impulse.sampleIntervalS, timeS, reflection, impedanceOhm, distanceM }
}

function parabola(left, center, right) {
  const denominator = left - 2 * center + right
  if (Math.abs(denominator) < 1e-24) return 0
  return Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / denominator))
}

export function invertTdr(trace, options) {
  exactKeys(options, ['referenceOhm', 'velocityMps', 'minTimeS', 'maxTimeS', 'guardSamples'], 'options')
  const referenceOhm = positive(options.referenceOhm, 'referenceOhm')
  const velocityMps = positive(options.velocityMps, 'velocityMps')
  const guardSamples = options.guardSamples ?? 1
  if (!Number.isSafeInteger(guardSamples) || guardSamples < 1) throw new RangeError('guardSamples must be a positive integer')
  if (!trace || !Array.isArray(trace.timeS) || !Array.isArray(trace.reflection) || trace.timeS.length !== trace.reflection.length || trace.timeS.length < 5)
    throw new RangeError('trace requires matching timeS and reflection arrays')
  const minimum = nonnegative(options.minTimeS ?? 0, 'minTimeS')
  const maximum = options.maxTimeS ?? trace.timeS.at(-1)
  finite(maximum, 'maxTimeS')
  if (!(maximum > minimum)) throw new RangeError('maxTimeS must exceed minTimeS')
  for (let index = 0; index < trace.timeS.length; index++) {
    finite(trace.timeS[index], 'trace.timeS[' + index + ']')
    finite(trace.reflection[index], 'trace.reflection[' + index + ']')
    if (index && !(trace.timeS[index] > trace.timeS[index - 1])) throw new RangeError('trace.timeS must be strictly increasing')
  }
  const changes = new Float64Array(trace.timeS.length)
  let best = -1
  for (let index = guardSamples; index < trace.timeS.length; index++) {
    if (trace.timeS[index] < minimum || trace.timeS[index] > maximum) continue
    changes[index] = Math.abs(trace.reflection[index] - trace.reflection[index - guardSamples])
    if (best < 0 || changes[index] > changes[best]) best = index
  }
  if (best <= guardSamples || best >= trace.timeS.length - 1 || !(changes[best] > 0)) throw new RangeError('No finite TDR discontinuity in the requested window')
  const offset = parabola(changes[best - 1], changes[best], changes[best + 1])
  const spacing = trace.timeS[best + 1] - trace.timeS[best]
  const timeS = trace.timeS[best] + offset * spacing
  const reflection = trace.reflection[best] + offset * (offset >= 0
    ? trace.reflection[best + 1] - trace.reflection[best] : trace.reflection[best] - trace.reflection[best - 1])
  const denominator = 1 - reflection
  const impedanceOhm = Math.abs(denominator) < 1e-12
    ? (1 + reflection < 0 || Object.is(1 + reflection, -0) ? -Infinity : Infinity)
    : referenceOhm * (1 + reflection) / denominator
  return { timeS, distanceM: timeS * velocityMps / 2, reflection, impedanceOhm, index: best }
}

function normalizedSection(section) {
  exactKeys(section, LINE_FIELDS, 'initialSection')
  const model = { referenceOhm: 50, elements: [{ kind: 'line', ...section }] }
  channelPoint(model, 1)
  return sectionCopy(model.elements[0])
}

function sectionCopy(section) {
  return Object.fromEntries(LINE_FIELDS.map(field => [field, section[field]]))
}

export function fitRlgc(observed, initialSection, bounds, options = {}) {
  exactKeys(options, ['passes', 'channel'], 'options')
  exactKeys(bounds, LINE_FIELDS, 'bounds')
  const passes = options.passes ?? 8
  if (!Number.isSafeInteger(passes) || passes < 1 || passes > 24) throw new RangeError('passes must be an integer from 1 to 24')
  const channel = options.channel ?? 'S11+S21'
  const channels = channel === 'S11' ? [0] : channel === 'S21' ? [1] : channel === 'S11+S21' ? [0, 1] : null
  if (!channels) throw new RangeError('channel must be S11, S21 or S11+S21')
  validateSweep(observed)
  let section = normalizedSection(initialSection)
  const keys = Object.keys(bounds)
  if (keys.length === 0) throw new RangeError('bounds must select at least one field')
  const steps = {}
  for (const key of keys) {
    const range = bounds[key]
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || !(range[1] > range[0]))
      throw new RangeError('bounds.' + key + ' must be [minimum, maximum]')
    if (section[key] < range[0] || section[key] > range[1]) throw new RangeError('initialSection.' + key + ' is outside bounds')
    steps[key] = (range[1] - range[0]) / 4
  }
  let evaluations = 0
  const costOf = trial => {
    const predicted = sweepChannel({ referenceOhm: observed.referenceOhm, elements: [{ kind: 'line', ...trial }] }, observed.frequenciesHz)
    let sum = 0
    let count = 0
    for (let row = 0; row < observed.s.length; row++) for (const index of channels) {
      const dr = predicted.s[row][index][0] - observed.s[row][index][0]
      const di = predicted.s[row][index][1] - observed.s[row][index][1]
      sum += dr * dr + di * di
      count += 2
    }
    evaluations++
    return sum / count
  }
  let cost = costOf(section)
  const history = []
  for (let pass = 0; pass < passes; pass++) {
    for (const key of keys) {
      let best = section
      let bestCost = cost
      for (const direction of [-1, 1]) {
        const value = Math.max(bounds[key][0], Math.min(bounds[key][1], section[key] + direction * steps[key]))
        if (value === section[key]) continue
        const trial = { ...section, [key]: value }
        const trialCost = costOf(trial)
        if (trialCost < bestCost) {
          best = trial
          bestCost = trialCost
        }
      }
      section = best
      cost = bestCost
    }
    history.push({ pass, cost, section: sectionCopy(section) })
    for (const key of keys) steps[key] /= 2
  }
  return { section: sectionCopy(section), cost, evaluations, history }
}
