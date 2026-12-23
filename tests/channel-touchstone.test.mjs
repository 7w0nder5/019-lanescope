import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTouchstone, writeTouchstone } from '../src/touchstone.mjs'

const DATA = {
  ports: 2,
  parameter: 'S',
  referenceOhm: 50,
  frequenciesHz: [1e9, 2e9],
  s: [
    [[0.1, 0.02], [0.8, -0.1], [0.8, -0.1], [0.08, 0.01]],
    [[0.12, 0.03], [0.7, -0.2], [0.7, -0.2], [0.09, 0.02]]
  ]
}

const close = (actual, expected, tolerance = 1e-10) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected)

test('two-port RI export is exact and round trips', () => {
  const text = writeTouchstone(DATA, { unit: 'GHz', format: 'RI', precision: 6 })
  assert.equal(text, `! LaneScope two-port S parameters
# GHZ S RI R 50.0000
1.00000 0.100000 0.0200000 0.800000 -0.100000 0.800000 -0.100000 0.0800000 0.0100000
2.00000 0.120000 0.0300000 0.700000 -0.200000 0.700000 -0.200000 0.0900000 0.0200000
`)
  const parsed = parseTouchstone(text)
  assert.deepEqual(parsed.frequenciesHz, DATA.frequenciesHz)
  for (let row = 0; row < DATA.s.length; row++) for (let column = 0; column < 4; column++) for (let part = 0; part < 2; part++)
    close(parsed.s[row][column][part], DATA.s[row][column][part], 1e-6)
})

test('MA and DB formats, comments and continuation lines parse consistently', () => {
  for (const format of ['MA', 'DB']) {
    const text = writeTouchstone(DATA, { unit: 'MHz', format, precision: 14 })
    const lines = text.split('\n')
    const fields = lines[2].split(' ')
    const wrapped = lines.slice(0, 2).join('\n') + '\n' + fields.slice(0, 5).join(' ') + ' ! first half\n' + fields.slice(5).join(' ') + '\n' + lines[3] + '\n'
    const parsed = parseTouchstone(wrapped)
    close(parsed.s[0][1][0], DATA.s[0][1][0], 1e-11)
    close(parsed.s[0][1][1], DATA.s[0][1][1], 1e-11)
  }
})

test('unsupported dialects and malformed records fail explicitly', () => {
  assert.throws(() => parseTouchstone('[Version] 2.0\n# GHZ S RI R 50'), /2.x/)
  assert.throws(() => parseTouchstone('# GHZ Y RI R 50\n1 0 0 0 0 0 0 0 0'), /Only S/)
  assert.throws(() => parseTouchstone('# GHZ S RI R 50\n1 0 0'), /nine numeric/)
  assert.throws(() => parseTouchstone('# GHZ S RI R 50\n1 0 0 1 0 1 0 0 0\n1 0 0 1 0 1 0 0 0'), /strictly increasing/)
})
