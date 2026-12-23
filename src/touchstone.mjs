export const TOUCHSTONE_UNITS = Object.freeze({ HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 })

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

function pair(first, second, format) {
  if (format === 'RI') return [first, second]
  const magnitude = format === 'DB' ? 10 ** (first / 20) : first
  const radians = second * Math.PI / 180
  return [magnitude * Math.cos(radians), magnitude * Math.sin(radians)]
}

function encoded([real, imaginary], format) {
  finite(real, 'S real')
  finite(imaginary, 'S imaginary')
  if (format === 'RI') return [real, imaginary]
  const magnitude = Math.hypot(real, imaginary)
  const angle = magnitude === 0 ? 0 : Math.atan2(imaginary, real) * 180 / Math.PI
  return [format === 'DB' ? 20 * Math.log10(Math.max(magnitude, 1e-300)) : magnitude, angle]
}

function normalizeData(data) {
  exactKeys(data, ['ports', 'parameter', 'referenceOhm', 'frequenciesHz', 's'], 'data')
  if (data.ports !== 2) throw new RangeError('Only two-port Touchstone data is supported')
  if (String(data.parameter).toUpperCase() !== 'S') throw new RangeError('Only S parameters are supported')
  const referenceOhm = positive(data.referenceOhm, 'data.referenceOhm')
  if ((!Array.isArray(data.frequenciesHz) && !ArrayBuffer.isView(data.frequenciesHz)) || data.frequenciesHz.length === 0)
    throw new RangeError('data.frequenciesHz must be a non-empty array')
  if (!Array.isArray(data.s) || data.s.length !== data.frequenciesHz.length)
    throw new RangeError('data.s must match data.frequenciesHz')
  const frequenciesHz = Array.from(data.frequenciesHz, (value, index) => {
    if (!(finite(value, 'frequency[' + index + ']') >= 0)) throw new RangeError('frequencies must be nonnegative')
    if (index && !(value > data.frequenciesHz[index - 1])) throw new RangeError('frequencies must be strictly increasing')
    return value
  })
  const s = data.s.map((row, rowIndex) => {
    if (!Array.isArray(row) || row.length !== 4) throw new RangeError('data.s[' + rowIndex + '] must contain four S parameters')
    return row.map((value, columnIndex) => {
      if (!Array.isArray(value) || value.length !== 2) throw new RangeError('S parameter must be a complex pair')
      return [finite(value[0], 'S real'), finite(value[1], 'S imaginary')]
    })
  })
  return { ports: 2, parameter: 'S', referenceOhm, frequenciesHz, s }
}

export function parseTouchstone(text, options = {}) {
  if (typeof text !== 'string') throw new TypeError('Touchstone input must be text')
  exactKeys(options, ['ports'], 'options')
  if ((options.ports ?? 2) !== 2) throw new RangeError('Only two-port Touchstone data is supported')
  const tokens = []
  let option = null
  for (const [index, raw] of text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n').entries()) {
    const line = raw.split('!')[0].trim()
    if (!line) continue
    if (line.startsWith('[')) throw new Error('Touchstone 2.x keywords are not supported at line ' + (index + 1))
    if (line.startsWith('#')) {
      if (option) throw new Error('Multiple Touchstone option lines')
      const fields = line.slice(1).trim().toUpperCase().split(/\s+/)
      if (fields.length !== 5 || fields[3] !== 'R') throw new Error('Expected # <unit> S <format> R <reference>')
      if (!(fields[0] in TOUCHSTONE_UNITS)) throw new Error('Unsupported frequency unit ' + fields[0])
      if (fields[1] !== 'S') throw new Error('Only S parameters are supported')
      if (!['RI', 'MA', 'DB'].includes(fields[2])) throw new Error('Unsupported Touchstone format ' + fields[2])
      option = { unit: fields[0], format: fields[2], referenceOhm: positive(Number(fields[4]), 'reference impedance') }
      continue
    }
    for (const field of line.split(/\s+/)) tokens.push({ value: field, line: index + 1 })
  }
  if (!option) throw new Error('Missing Touchstone option line')
  if (tokens.length === 0 || tokens.length % 9 !== 0) throw new Error('Two-port Touchstone records require nine numeric fields')
  const frequenciesHz = []
  const s = []
  for (let offset = 0; offset < tokens.length; offset += 9) {
    const values = tokens.slice(offset, offset + 9).map(token => {
      const value = Number(token.value)
      if (!Number.isFinite(value)) throw new Error('Invalid numeric value at line ' + token.line)
      return value
    })
    const frequencyHz = values[0] * TOUCHSTONE_UNITS[option.unit]
    if (frequencyHz < 0) throw new RangeError('Touchstone frequency must be nonnegative')
    if (frequenciesHz.length && !(frequencyHz > frequenciesHz.at(-1))) throw new RangeError('Touchstone frequencies must be strictly increasing')
    frequenciesHz.push(frequencyHz)
    s.push([pair(values[1], values[2], option.format), pair(values[3], values[4], option.format),
      pair(values[5], values[6], option.format), pair(values[7], values[8], option.format)])
  }
  return { ports: 2, parameter: 'S', referenceOhm: option.referenceOhm, frequenciesHz, s }
}

export function writeTouchstone(data, options = {}) {
  exactKeys(options, ['unit', 'format', 'precision'], 'options')
  const normalized = normalizeData(data)
  const unit = String(options.unit ?? 'GHz').toUpperCase()
  const format = String(options.format ?? 'RI').toUpperCase()
  const precision = options.precision ?? 12
  if (!(unit in TOUCHSTONE_UNITS)) throw new RangeError('Unsupported frequency unit ' + unit)
  if (!['RI', 'MA', 'DB'].includes(format)) throw new RangeError('Unsupported Touchstone format ' + format)
  if (!Number.isSafeInteger(precision) || precision < 3 || precision > 17) throw new RangeError('precision must be an integer from 3 to 17')
  const number = value => Number(value).toPrecision(precision)
  const lines = ['! LaneScope two-port S parameters', '# ' + unit + ' S ' + format + ' R ' + number(normalized.referenceOhm)]
  for (let index = 0; index < normalized.frequenciesHz.length; index++) {
    const fields = [number(normalized.frequenciesHz[index] / TOUCHSTONE_UNITS[unit])]
    for (const value of normalized.s[index]) fields.push(...encoded(value, format).map(number))
    lines.push(fields.join(' '))
  }
  return lines.join('\n') + '\n'
}
