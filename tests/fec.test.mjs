import test from 'node:test'
import assert from 'node:assert/strict'
import { RS544_514, bitsToSymbols, symbolsToBits, encodeRs544, rs544Syndromes, decodeRs544, classifyRs544Decode, injectBitErrors, interleaveRs544Codewords, deinterleaveRs544Codewords } from '../src/fec.mjs'

const data = seed => Array.from({ length: RS544_514.dataSymbols }, (_, index) => (index * 37 + seed * 101 + 11) % RS544_514.fieldOrder)

function corrupt(codeword, count) {
  const received = codeword.slice()
  for (let index = 0; index < count; index++) received[index * 29] ^= index * 7 + 1
  return received
}

test('locks the authorized field and code dimensions without claiming a complete PCS', () => {
  assert.deepEqual(RS544_514, {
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
})

test('maps symbol coefficient bit zero first and round trips bits', () => {
  const bits = [1, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]
  assert.deepEqual(bitsToSymbols(bits), [517, 682])
  assert.deepEqual(symbolsToBits([517, 682]), bits)
})

test('systematic encoding orders 514 data symbols before 30 parity symbols', () => {
  const message = data(1)
  const codeword = encodeRs544(message)
  assert.equal(codeword.length, 544)
  assert.deepEqual(codeword.slice(0, 514), message)
  assert.deepEqual(rs544Syndromes(codeword), new Array(30).fill(0))
})

test('clean decoding preserves a valid codeword', () => {
  const message = data(2)
  const codeword = encodeRs544(message)
  const result = decodeRs544(codeword)
  assert.equal(result.status, 'clean')
  assert.equal(result.correctedSymbolCount, 0)
  assert.deepEqual(result.dataSymbols, message)
  assert.deepEqual(classifyRs544Decode(result, message), { outcome: 'correct', dataMatch: true })
})

test('corrects the exact fifteen-symbol design boundary', () => {
  const message = data(3)
  const result = decodeRs544(corrupt(encodeRs544(message), 15))
  assert.equal(result.status, 'corrected')
  assert.equal(result.correctedSymbolCount, 15)
  assert.deepEqual(result.dataSymbols, message)
  assert.ok(result.syndromesBefore.some(value => value !== 0))
  assert.ok(result.syndromesAfter.every(value => value === 0))
})

test('reports a deterministic sixteen-symbol pattern as detected failure', () => {
  const message = data(4)
  const result = decodeRs544(corrupt(encodeRs544(message), 16))
  assert.equal(result.status, 'uncorrectable')
  assert.deepEqual(classifyRs544Decode(result, message), { outcome: 'detectedFailure', dataMatch: false })
})

test('classifies a different valid codeword as an externally observed miscorrection', () => {
  const expected = data(5)
  const different = data(6)
  const result = decodeRs544(encodeRs544(different))
  assert.equal(result.status, 'clean')
  assert.deepEqual(classifyRs544Decode(result, expected), { outcome: 'miscorrection', dataMatch: false })
})

test('injects arbitrary bit errors across a ten-bit symbol boundary', () => {
  const message = data(7)
  const bits = symbolsToBits(encodeRs544(message))
  const received = bitsToSymbols(injectBitErrors(bits, [9, 10]))
  const result = decodeRs544(received)
  assert.equal(result.status, 'corrected')
  assert.deepEqual(result.correctedPositions, [0, 1])
  assert.deepEqual(result.dataSymbols, message)
})

test('block interleaving supports a shallow final group and round trips', () => {
  const codewords = Array.from({ length: 5 }, (_, index) => encodeRs544(data(index + 8)))
  const interleaved = interleaveRs544Codewords(codewords, 3)
  assert.deepEqual(interleaved.blockCodewordCounts, [3, 2])
  assert.equal(interleaved.symbols.length, 5 * 544)
  assert.deepEqual(deinterleaveRs544Codewords(interleaved), codewords)
})

test('rejects invalid lengths, values, positions, depths and metadata', () => {
  assert.throws(() => bitsToSymbols([0]), /multiple of 10/)
  assert.throws(() => bitsToSymbols([0, 0, 0, 0, 0, 0, 0, 0, 0, 2]), /0 or 1/)
  assert.throws(() => encodeRs544(new Array(513).fill(0)), /exactly 514/)
  assert.throws(() => decodeRs544(new Array(544).fill(1024)), /0 through 1023/)
  assert.throws(() => injectBitErrors([0, 1], [1, 1]), /duplicates/)
  assert.throws(() => injectBitErrors([0, 1], [2]), /out of range/)
  assert.throws(() => interleaveRs544Codewords([], 1), /non-empty/)
  assert.throws(() => interleaveRs544Codewords([new Array(544).fill(0)], 0), /positive integer/)
  assert.throws(() => deinterleaveRs544Codewords({ depth: 1, codewordLength: 544, blockCodewordCounts: [1], symbols: new Array(543).fill(0) }), /exactly 544/)
})
