import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { readNetwork } from '../src/mixed.mjs'
import { simulate } from '../src/link.mjs'
import { hardwareReplay } from '../src/equalizer.mjs'
import { grayCode } from '../src/symbols.mjs'

const input = readFileSync('network.s4p')
if (createHash('sha256').update(input).digest('hex') !== 'c5a90d135cb6edd4106f89b7b41017f2bfa37831977cee5f1d5258e5202e1b8c')
  throw Error('Expected the original TE backplane through path')
const archive = JSON.parse(readFileSync(new URL('../validation/measurements/replays.json', import.meta.url)))
const network = readNetwork(input.toString('ascii'), 4, '13|24')
const { config, data, clock } = simulate(archive.settings.board, network)
const { eq, fixed, limited, saturations } = hardwareReplay(config, data, clock)
const { symbols, trainStart, payloadStart } = data
if (payloadStart - trainStart !== 1024 || eq.delay !== 1 || limited || saturations)
  throw Error('Unexpected training window, lookahead or saturation')
function quantize(x, scale) {
  const q = Math.sign(x) * Math.round(Math.abs(x) * scale)
  return Math.min(32767, Math.max(-32768, q)) & 65535
}
const taps = weights => Array.from(weights, x => quantize(x, 16384).toString(16).padStart(4,'0')).reverse().join('')
writeFileSync('taps.vh', "localparam [63:0] FFE = 64'h" + taps(eq.forward) +
  ";\nlocalparam [31:0] DFE = 32'h" + taps(eq.feedback) + ";\n")
const events = [], frame = Buffer.alloc(8 + 1024*4)
frame.write('LS19v001')
let bitErrors = 0
for (let i = trainStart; i < payloadStart + 1024; i++) {
  const sample = quantize(clock.values[i+1], 256)
  const ref = grayCode(symbols[i])
  events.push((sample | ref << 16).toString(16).padStart(5, '0'))
  if (i < payloadStart) continue
  const j = i - payloadStart
  const gray = grayCode(fixed.decisions[j])
  const errors = [0, 1, 1, 2][gray ^ ref]
  bitErrors += errors
  const q8 = (fixed.out[j] * 256) & 0x3ffff
  frame.writeUInt32BE((errors << 20) | (gray << 18) | q8, 8 + j*4)
}
writeFileSync('events.hex', events.join('\n') + '\n')
writeFileSync('expected.bin', frame)
console.log({ training: 1024, scored: 1024, bitErrors })
