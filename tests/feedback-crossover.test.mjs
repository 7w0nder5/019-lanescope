import test from 'node:test'
import assert from 'node:assert/strict'
import { simulate } from '../src/link.mjs'

test('feedback can lower or raise the error count on the same payload', () => {
  const reference = simulate()
  const rows = [200, 300, 370, 450, 500, 600].map(length => {
    const { data, rx, config } = length === reference.config.length ? reference : simulate({ length })
    assert.deepEqual(data.symbols, reference.data.symbols)
    assert.equal(config.rate, reference.config.rate)
    assert.equal(rx.adc.bits.length, 8192)
    return { mm: length, direct: rx.adc.bitErrors, ffe: rx.linear.bitErrors,
      dfe: rx.dfe.bitErrors, difference: rx.dfe.bitErrors - rx.linear.bitErrors,
      oracle: rx.genie.bitErrors }
  })
  console.table(rows)
  const nominal = rows.find(r => r.mm === 370)
  const long = rows.find(r => r.mm === 600)
  assert.equal(nominal.difference, -22)
  assert.equal(long.difference, 95)
  assert.ok(long.oracle < long.ffe)
})
