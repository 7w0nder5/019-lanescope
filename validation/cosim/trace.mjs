import { readFileSync } from 'node:fs'
import { readNetwork } from '../../src/mixed.mjs'
import { simulate } from '../../src/link.mjs'
import { hardwareReplay } from '../../src/equalizer.mjs'
import { PRESETS } from '../../src/presets.mjs'
import { grayCode } from '../../src/symbols.mjs'

function generate(name,input,network=null) {
  const {data,config,clock}=simulate(input,network)
  const {eq,fixed,floating,limited,tapDifferences,saturations}=hardwareReplay(config,data,clock)
  const {trainStart:start,payloadStart,end}=data
  if(eq.delay!==1) throw Error('Testbench requires one-symbol lookahead')
  const samples=Array.from(clock.values.slice(start+1,end+1))
  const refs=Array.from(data.symbols.slice(start,end),grayCode)
  const q8=Array.from(fixed.out,x=>x*256)
  const gray=Array.from(fixed.decisions,grayCode)
  const meta={name,training:payloadStart-start,payload:config.count,lossDb:data.pulse.il,
    fixed:fixed.bitErrors,float:floating.bitErrors,limited,tapDifferences,saturations}
  return {meta,coefficients:[...eq.forward,...eq.feedback],samples,refs,q8,gray}
}
if (process.argv.length===2) {
  for (const p of PRESETS) console.log(JSON.stringify(generate(p.id,p.config)))
} else {
  const network=readNetwork(readFileSync(0,'utf8'),4,'13|24')
  console.log(JSON.stringify(generate(process.argv[2],JSON.parse(process.argv[3]),network)))
}
