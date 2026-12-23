import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { RS544_514, encodeRs544, rs544Syndromes, decodeRs544, classifyRs544Decode, symbolsToBits, bitsToSymbols, injectBitErrors, interleaveRs544Codewords, deinterleaveRs544Codewords } from '../../src/fec.mjs'

const here = dirname(fileURLToPath(import.meta.url))

function stream(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
}

function digest(symbols) {
  const bytes = Buffer.alloc(symbols.length * 2)
  symbols.forEach((symbol, index) => bytes.writeUInt16LE(symbol, index * 2))
  return createHash('sha256').update(bytes).digest('hex')
}

const cases = []
for (let caseIndex = 0; caseIndex < 33; caseIndex++) {
  const random = stream(0x544514 ^ caseIndex)
  const data = Array.from({ length: RS544_514.dataSymbols }, () => random() & 0x3ff)
  const errorCount = caseIndex === 32 ? 16 : caseIndex % 16
  const used = new Set()
  const errorPositions = []
  const errorValues = []
  while (errorPositions.length < errorCount) {
    const position = random() % RS544_514.codewordSymbols
    if (used.has(position)) continue
    used.add(position)
    errorPositions.push(position)
    errorValues.push((random() % 1023) + 1)
  }
  cases.push({ data, errorPositions, errorValues })
}

const vectorsPath = join(here, 'vectors.json')
const referencePath = join(here, 'reference.json')
writeFileSync(vectorsPath, JSON.stringify({ cases }, null, 2) + '\n')
const pythonRun = spawnSync('python', ['-B', join(here, 'reference.py'), vectorsPath, referencePath], { encoding: 'utf8' })
if (pythonRun.status !== 0) throw new Error('independent Python reference failed: ' + (pythonRun.stderr || pythonRun.stdout))
const reference = JSON.parse(readFileSync(referencePath, 'utf8'))
if (reference.cases.length !== cases.length) throw new Error('reference case count mismatch')

let parityMismatches = 0
let syndromeMismatches = 0
let statusMismatches = 0
let positionMismatches = 0
let dataMismatches = 0
let correctedCases = 0
let correctedSymbols = 0
for (let index = 0; index < cases.length; index++) {
  const item = cases[index]
  const expected = reference.cases[index]
  const codeword = encodeRs544(item.data)
  const received = codeword.slice()
  item.errorPositions.forEach((position, errorIndex) => { received[position] ^= item.errorValues[errorIndex] })
  const result = decodeRs544(received)
  if (JSON.stringify(codeword.slice(514)) !== JSON.stringify(expected.parity)) parityMismatches++
  if (JSON.stringify(rs544Syndromes(codeword)) !== JSON.stringify(expected.syndromes)) syndromeMismatches++
  if (result.status !== expected.status) statusMismatches++
  if (JSON.stringify(result.correctedPositions) !== JSON.stringify(expected.positions)) positionMismatches++
  if (digest(result.dataSymbols) !== expected.dataDigest) dataMismatches++
  if (result.status === 'corrected') {
    correctedCases++
    correctedSymbols += result.correctedSymbolCount
  }
}

const codewords = cases.slice(0, 7).map(item => encodeRs544(item.data))
const interleaved = interleaveRs544Codewords(codewords, 4)
const interleaveRoundTrip = JSON.stringify(deinterleaveRs544Codewords(interleaved)) === JSON.stringify(codewords)
const firstBits = symbolsToBits(interleaved.symbols)
const burstPositions = Array.from({ length: 40 }, (_, index) => 125 + index)
const burstSymbols = bitsToSymbols(injectBitErrors(firstBits, burstPositions))
const burstCodewords = deinterleaveRs544Codewords({ ...interleaved, symbols: burstSymbols })
const burstStatuses = burstCodewords.map(codeword => decodeRs544(codeword).status)

const expectedData = cases[0].data
const wrongValid = decodeRs544(encodeRs544(cases[1].data))
const miscorrection = classifyRs544Decode(wrongValid, expectedData)
const detectedFailure = classifyRs544Decode(decodeRs544((() => {
  const output = encodeRs544(cases[32].data)
  cases[32].errorPositions.forEach((position, index) => { output[position] ^= cases[32].errorValues[index] })
  return output
})()), cases[32].data)

const mismatchTotal = parityMismatches + syndromeMismatches + statusMismatches + positionMismatches + dataMismatches
const summary = {
  model: 'educational RS(544,514) communication error correction, not a complete PCS',
  parameters: RS544_514,
  sources: {
    formal: 'ITU-T G.709.5 (03/2024), Figure 14 and related formulae',
    draft: 'IEEE P802.3bs D1.4, 119.2.4.5 and following allocation text',
    draftNotice: 'IEEE P802.3bs D1.4 is a draft and is used only for the stated symbol and bit ordering',
    interleaverNotice: 'The block interleaver is a teaching simplification and is not a complete PCS'
  },
  independentReference: {
    runtime: 'python ' + reference.python,
    implementation: reference.implementation,
    cases: cases.length,
    correctableCases: 32,
    overBoundaryCases: 1,
    parityMismatches,
    syndromeMismatches,
    statusMismatches,
    positionMismatches,
    dataMismatches,
    mismatchTotal
  },
  correction: { correctedCases, correctedSymbols, detectedFailure },
  miscorrection,
  interleaving: {
    depth: 4,
    codewords: codewords.length,
    roundTrip: interleaveRoundTrip,
    injectedConsecutiveBits: burstPositions.length,
    burstStatuses
  }
}
writeFileSync(join(here, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
if (mismatchTotal !== 0 || !interleaveRoundTrip || miscorrection.outcome !== 'miscorrection' || detectedFailure.outcome !== 'detectedFailure')
  throw new Error('FEC validation mismatch')
console.log(JSON.stringify(summary))
