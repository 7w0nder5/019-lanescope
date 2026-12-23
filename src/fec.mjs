const FIELD_MASK = 0x3ff
const FIELD_PERIOD = 1023

export const RS544_514 = Object.freeze({
  fieldBits: 10,
  fieldOrder: 1024,
  primitivePolynomial: 0x409,
  dataSymbols: 514,
  paritySymbols: 30,
  codewordSymbols: 544,
  correctionSymbols: 15,
  firstRoot: 0,
  lastRoot: 29,
  bitsPerSymbol: 10
})

const EXP = new Uint16Array(FIELD_PERIOD * 2)
const LOG = new Int16Array(RS544_514.fieldOrder)
LOG.fill(-1)
let fieldValue = 1
for (let exponent = 0; exponent < FIELD_PERIOD; exponent++) {
  EXP[exponent] = fieldValue
  LOG[fieldValue] = exponent
  fieldValue <<= 1
  if (fieldValue & RS544_514.fieldOrder) fieldValue ^= RS544_514.primitivePolynomial
}
for (let exponent = FIELD_PERIOD; exponent < EXP.length; exponent++) EXP[exponent] = EXP[exponent - FIELD_PERIOD]

function gfMul(left, right) {
  if (left === 0 || right === 0) return 0
  return EXP[LOG[left] + LOG[right]]
}

function gfDiv(left, right) {
  if (right === 0) throw new RangeError('division by zero in GF(2^10)')
  if (left === 0) return 0
  return EXP[(LOG[left] - LOG[right] + FIELD_PERIOD) % FIELD_PERIOD]
}

function gfPower(exponent) {
  return EXP[((exponent % FIELD_PERIOD) + FIELD_PERIOD) % FIELD_PERIOD]
}

function gfElementPower(value, exponent) {
  if (exponent === 0) return 1
  if (value === 0) return 0
  return gfPower(LOG[value] * exponent)
}

function validateArray(value, label) {
  if (!Array.isArray(value) && !ArrayBuffer.isView(value)) throw new TypeError(label + ' must be an array')
  return Array.from(value)
}

function validateSymbols(value, length, label) {
  const symbols = validateArray(value, label)
  if (length !== null && symbols.length !== length) throw new RangeError(label + ' must contain exactly ' + length + ' symbols')
  for (let index = 0; index < symbols.length; index++) {
    if (!Number.isInteger(symbols[index]) || symbols[index] < 0 || symbols[index] > FIELD_MASK)
      throw new RangeError(label + '[' + index + '] must be an integer from 0 through 1023')
  }
  return symbols
}

function validateBits(value, label) {
  const bits = validateArray(value, label)
  for (let index = 0; index < bits.length; index++) {
    if (bits[index] !== 0 && bits[index] !== 1) throw new RangeError(label + '[' + index + '] must be 0 or 1')
  }
  return bits
}

function multiplyPolynomials(left, right) {
  const product = new Array(left.length + right.length - 1).fill(0)
  for (let i = 0; i < left.length; i++) {
    for (let j = 0; j < right.length; j++) product[i + j] ^= gfMul(left[i], right[j])
  }
  return product
}

let generator = [1]
for (let root = RS544_514.firstRoot; root <= RS544_514.lastRoot; root++)
  generator = multiplyPolynomials(generator, [1, gfPower(root)])
const GENERATOR = Object.freeze(generator)

function evaluateDescending(coefficients, value) {
  let result = 0
  for (const coefficient of coefficients) result = gfMul(result, value) ^ coefficient
  return result
}

function evaluateAscending(coefficients, value) {
  let result = 0
  for (let index = coefficients.length - 1; index >= 0; index--) result = gfMul(result, value) ^ coefficients[index]
  return result
}

export function bitsToSymbols(bits) {
  const normalized = validateBits(bits, 'bits')
  if (normalized.length % RS544_514.bitsPerSymbol !== 0) throw new RangeError('bits length must be a multiple of 10')
  const symbols = []
  for (let offset = 0; offset < normalized.length; offset += RS544_514.bitsPerSymbol) {
    let symbol = 0
    for (let bit = 0; bit < RS544_514.bitsPerSymbol; bit++) symbol |= normalized[offset + bit] << bit
    symbols.push(symbol)
  }
  return symbols
}

export function symbolsToBits(symbols) {
  const normalized = validateSymbols(symbols, null, 'symbols')
  const bits = []
  for (const symbol of normalized) {
    for (let bit = 0; bit < RS544_514.bitsPerSymbol; bit++) bits.push((symbol >>> bit) & 1)
  }
  return bits
}

export function encodeRs544(dataSymbols) {
  const data = validateSymbols(dataSymbols, RS544_514.dataSymbols, 'dataSymbols')
  const dividend = [...data, ...new Array(RS544_514.paritySymbols).fill(0)]
  for (let index = 0; index < RS544_514.dataSymbols; index++) {
    const factor = dividend[index]
    if (factor === 0) continue
    for (let term = 0; term < GENERATOR.length; term++) dividend[index + term] ^= gfMul(factor, GENERATOR[term])
  }
  return [...data, ...dividend.slice(RS544_514.dataSymbols)]
}

export function rs544Syndromes(codewordSymbols) {
  const codeword = validateSymbols(codewordSymbols, RS544_514.codewordSymbols, 'codewordSymbols')
  return Array.from({ length: RS544_514.paritySymbols }, (_, root) => evaluateDescending(codeword, gfPower(root)))
}

function locatorFromSyndromes(syndromes) {
  const capacity = RS544_514.paritySymbols + 1
  let current = new Array(capacity).fill(0)
  let previous = new Array(capacity).fill(0)
  current[0] = 1
  previous[0] = 1
  let degree = 0
  let shift = 1
  let previousDiscrepancy = 1
  for (let step = 0; step < syndromes.length; step++) {
    let discrepancy = syndromes[step]
    for (let index = 1; index <= degree; index++) discrepancy ^= gfMul(current[index], syndromes[step - index])
    if (discrepancy === 0) {
      shift++
      continue
    }
    const saved = current.slice()
    const scale = gfDiv(discrepancy, previousDiscrepancy)
    for (let index = 0; index + shift < capacity; index++) current[index + shift] ^= gfMul(scale, previous[index])
    if (2 * degree <= step) {
      degree = step + 1 - degree
      previous = saved
      previousDiscrepancy = discrepancy
      shift = 1
    } else shift++
  }
  return { coefficients: current.slice(0, degree + 1), degree }
}

function findErrorPositions(locator) {
  const positions = []
  for (let position = 0; position < RS544_514.codewordSymbols; position++) {
    const power = RS544_514.codewordSymbols - 1 - position
    if (evaluateAscending(locator.coefficients, gfPower(-power)) === 0) positions.push(position)
  }
  return positions
}

function solveMagnitudes(syndromes, positions) {
  const count = positions.length
  const matrix = Array.from({ length: count }, (_, row) => {
    const values = positions.map(position => {
      const power = RS544_514.codewordSymbols - 1 - position
      return gfElementPower(gfPower(power), row)
    })
    values.push(syndromes[row])
    return values
  })
  for (let column = 0; column < count; column++) {
    let pivot = column
    while (pivot < count && matrix[pivot][column] === 0) pivot++
    if (pivot === count) return null
    if (pivot !== column) [matrix[pivot], matrix[column]] = [matrix[column], matrix[pivot]]
    const divisor = matrix[column][column]
    for (let entry = column; entry <= count; entry++) matrix[column][entry] = gfDiv(matrix[column][entry], divisor)
    for (let row = 0; row < count; row++) {
      if (row === column || matrix[row][column] === 0) continue
      const factor = matrix[row][column]
      for (let entry = column; entry <= count; entry++) matrix[row][entry] ^= gfMul(factor, matrix[column][entry])
    }
  }
  return matrix.map(row => row[count])
}

function decodeResult(status, codeword, positions, locatorDegree, before, after) {
  return {
    status,
    dataSymbols: codeword.slice(0, RS544_514.dataSymbols),
    codewordSymbols: codeword,
    correctedPositions: positions,
    correctedSymbolCount: positions.length,
    locatorDegree,
    syndromesBefore: before,
    syndromesAfter: after
  }
}

export function decodeRs544(receivedSymbols) {
  const received = validateSymbols(receivedSymbols, RS544_514.codewordSymbols, 'receivedSymbols')
  const before = rs544Syndromes(received)
  if (before.every(value => value === 0)) return decodeResult('clean', received, [], 0, before, before.slice())
  const locator = locatorFromSyndromes(before)
  if (locator.degree === 0 || locator.degree > RS544_514.correctionSymbols)
    return decodeResult('uncorrectable', received, [], locator.degree, before, before.slice())
  const positions = findErrorPositions(locator)
  if (positions.length !== locator.degree)
    return decodeResult('uncorrectable', received, [], locator.degree, before, before.slice())
  const magnitudes = solveMagnitudes(before, positions)
  if (magnitudes === null) return decodeResult('uncorrectable', received, [], locator.degree, before, before.slice())
  const corrected = received.slice()
  for (let index = 0; index < positions.length; index++) corrected[positions[index]] ^= magnitudes[index]
  const after = rs544Syndromes(corrected)
  if (after.some(value => value !== 0)) return decodeResult('uncorrectable', received, [], locator.degree, before, before.slice())
  return decodeResult('corrected', corrected, positions, locator.degree, before, after)
}

export function classifyRs544Decode(result, expectedDataSymbols) {
  if (result === null || typeof result !== 'object' || !['clean', 'corrected', 'uncorrectable'].includes(result.status))
    throw new TypeError('result must be returned by decodeRs544')
  const expected = validateSymbols(expectedDataSymbols, RS544_514.dataSymbols, 'expectedDataSymbols')
  const observed = validateSymbols(result.dataSymbols, RS544_514.dataSymbols, 'result.dataSymbols')
  const dataMatch = observed.every((value, index) => value === expected[index])
  let outcome = 'miscorrection'
  if (result.status === 'uncorrectable') outcome = 'detectedFailure'
  else if (dataMatch) outcome = 'correct'
  return { outcome, dataMatch }
}

export function injectBitErrors(bits, bitPositions) {
  const output = validateBits(bits, 'bits')
  const positions = validateArray(bitPositions, 'bitPositions')
  const seen = new Set()
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index]
    if (!Number.isInteger(position)) throw new TypeError('bitPositions[' + index + '] must be an integer')
    if (position < 0 || position >= output.length) throw new RangeError('bitPositions[' + index + '] is out of range')
    if (seen.has(position)) throw new RangeError('bitPositions must not contain duplicates')
    seen.add(position)
    output[position] ^= 1
  }
  return output
}

export function interleaveRs544Codewords(codewords, depth) {
  if (!Array.isArray(codewords) || codewords.length === 0) throw new RangeError('codewords must be a non-empty array')
  if (!Number.isInteger(depth) || depth < 1) throw new RangeError('depth must be a positive integer')
  const normalized = codewords.map((codeword, index) => validateSymbols(codeword, RS544_514.codewordSymbols, 'codewords[' + index + ']'))
  const blockCodewordCounts = []
  const symbols = []
  for (let start = 0; start < normalized.length; start += depth) {
    const count = Math.min(depth, normalized.length - start)
    blockCodewordCounts.push(count)
    for (let symbol = 0; symbol < RS544_514.codewordSymbols; symbol++) {
      for (let row = 0; row < count; row++) symbols.push(normalized[start + row][symbol])
    }
  }
  return { depth, codewordLength: RS544_514.codewordSymbols, blockCodewordCounts, symbols }
}

export function deinterleaveRs544Codewords(interleaved) {
  if (interleaved === null || typeof interleaved !== 'object' || Array.isArray(interleaved))
    throw new TypeError('interleaved must be an object')
  const keys = Object.keys(interleaved).sort()
  const expectedKeys = ['blockCodewordCounts', 'codewordLength', 'depth', 'symbols']
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index]))
    throw new RangeError('interleaved has unknown or missing fields')
  if (!Number.isInteger(interleaved.depth) || interleaved.depth < 1) throw new RangeError('interleaved.depth must be a positive integer')
  if (interleaved.codewordLength !== RS544_514.codewordSymbols) throw new RangeError('interleaved.codewordLength must be 544')
  const counts = validateArray(interleaved.blockCodewordCounts, 'interleaved.blockCodewordCounts')
  if (counts.length === 0) throw new RangeError('interleaved.blockCodewordCounts must be non-empty')
  for (let index = 0; index < counts.length; index++) {
    const count = counts[index]
    if (!Number.isInteger(count) || count < 1 || count > interleaved.depth)
      throw new RangeError('interleaved.blockCodewordCounts[' + index + '] is invalid')
    if (index < counts.length - 1 && count !== interleaved.depth)
      throw new RangeError('only the final interleaving block may be shallow')
  }
  const symbols = validateSymbols(interleaved.symbols, counts.reduce((sum, count) => sum + count, 0) * RS544_514.codewordSymbols, 'interleaved.symbols')
  const codewords = []
  let offset = 0
  for (const count of counts) {
    const block = Array.from({ length: count }, () => new Array(RS544_514.codewordSymbols))
    for (let symbol = 0; symbol < RS544_514.codewordSymbols; symbol++) {
      for (let row = 0; row < count; row++) block[row][symbol] = symbols[offset++]
    }
    codewords.push(...block)
  }
  return codewords
}
