const { readFile, writeFile } = await import('node:fs/promises')
const { createHash } = await import('node:crypto')
const { fileURLToPath } = await import('node:url')
const { dirname, join, resolve } = await import('node:path')

const directory = dirname(fileURLToPath(import.meta.url))
const root = resolve(directory, '..', '..')
const vectors = JSON.parse(await readFile(join(directory, 'vectors.json'), 'utf8'))
const reference = JSON.parse(await readFile(join(directory, 'reference.json'), 'utf8'))

if (vectors.schema !== 'lanescope-line-v1') throw new Error('Unexpected vectors schema')
if (reference.schema !== 'lanescope-line-reference-v1') throw new Error('Unexpected reference schema')
if (!(reference.python.maximumComplexError < 1e-10)) throw new Error('Python complex error exceeds 1e-10')
if (!(reference.ngspice.maximumComplexError < 2e-4)) throw new Error('ngspice ladder error exceeds 2e-4')
if (!(reference.ngspice.maximumFrequencyErrorHz < 1)) throw new Error('ngspice frequency grid mismatch')
if (vectors.touchstone.roundTripPoints !== vectors.distributedLine.frequenciesHz.length)
  throw new Error('Touchstone round-trip point count mismatch')
if (!vectors.inverseDftBenchmark.every(item => Number.isFinite(item.elapsedMs) && item.elapsedMs > 0))
  throw new Error('Invalid inverse DFT benchmark')

const files = [
  'src/channel.mjs',
  'src/touchstone.mjs',
  'src/tdr.mjs',
  'tests/channel.test.mjs',
  'tests/channel-touchstone.test.mjs',
  'tests/channel-tdr.test.mjs',
  'docs/channel.md',
  'validation/line/generate.mjs',
  'validation/line/reference.py',
  'validation/line/check.mjs'
]
const sourceHashes = {}
for (const file of files) {
  const content = await readFile(join(root, file))
  sourceHashes[file] = createHash('sha256').update(content).digest('hex')
}
const recordHashes = {}
for (const file of ['validation/line/vectors.json', 'validation/line/reference.json']) {
  const content = await readFile(join(root, file))
  recordHashes[file] = createHash('sha256').update(content).digest('hex')
}

const summary = {
  schema: 'lanescope-line-summary-v1',
  status: 'pass',
  commands: [
    'node --test tests/channel*.test.mjs',
    'node validation/line/generate.mjs',
    'python validation/line/reference.py --vectors validation/line/vectors.json --output validation/line/reference.json --ngspice <executable>',
    'node validation/line/check.mjs'
  ],
  tools: { node: vectors.generator.runtime, python: reference.python.version, ngspice: reference.ngspice.version },
  results: {
    pythonMaximumComplexError: reference.python.maximumComplexError,
    ngspiceMaximumComplexError: reference.ngspice.maximumComplexError,
    ngspiceMaximumFrequencyErrorHz: reference.ngspice.maximumFrequencyErrorHz,
    ngspiceCells: reference.ngspice.cells,
    tdrInversion: vectors.tdr.inversion,
    fitCost: vectors.fit.result.cost,
    fitEvaluations: vectors.fit.result.evaluations,
    inverseDftBenchmark: vectors.inverseDftBenchmark
  },
  sourceHashes,
  recordHashes
}

await writeFile(join(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
