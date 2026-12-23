import { mkdirSync,writeFileSync,readFileSync } from 'node:fs'
import { PRESETS } from '../src/presets.mjs'
import { projectJson } from '../src/settings.mjs'
import { simulate,summary } from '../src/link.mjs'
const verify=process.argv.includes('--check')
const rows=['id,view,baud_GBd,loss_dB,bits,adc_errors,ffe_errors,dfe_errors,oracle_errors,evm,clipped']
function store(file,text) {
  if (verify) {
    if (readFileSync(file,'utf8').replaceAll('\r\n','\n')!==text) throw Error('Example mismatch '+file)
  } else writeFileSync(file,text)
}
if (!verify) mkdirSync('examples',{recursive:true})
for (const recipe of PRESETS) {
  const {config,id,view}=recipe
  const s=summary(simulate(config))
  const {adc,linear,dfe,genie}=s
  const metrics=[config.rate,s.lossDb.toFixed(6),s.payloadBits,adc.bitErrors,linear.bitErrors,
    dfe.bitErrors,genie.bitErrors,dfe.evm.toFixed(7),s.clipped]
  if (!metrics.every(x=>Number.isFinite(Number(x)))) throw Error('Nonfinite '+id)
  rows.push([id,view,...metrics].join(','))
  store('examples/'+id+'.json',projectJson(config))
}
store('examples/results.csv',rows.join('\n')+'\n')
console.log('Validated',PRESETS.length,'link presets')
