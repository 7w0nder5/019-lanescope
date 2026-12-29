import { readFileSync,existsSync } from 'node:fs'
import { formatPairs } from './pairs.mjs'
import { transferReport } from '../src/transfer.mjs'
const file=name=>new URL('../'+name,import.meta.url)
export function records(dev=false) {
  const paths={
    measurements:'measurements/results',replays:'measurements/replays',dsp:'dsp/summary',
    circuit:'line/summary',hardware:'hardware/summary',fec:'fec/summary',fixture:'fixture/summary',
    cosim:'cosim/summary',paired:'paired/summary',population:'population/summary',exact:'population/exact',
    precision:'precision/summary',audit:'audit',reference:'reference'
  }
  const data={}
  for (const [k,path] of Object.entries(paths)) {
    const name='validation/'+path+'.json'
    if (dev && !existsSync(file(name))) {
      if (existsSync(file('out/'+k+'.json'))) data[k]=JSON.parse(readFileSync(file('out/'+k+'.json'),'utf8'))
      continue
    }
    data[k]=JSON.parse(readFileSync(file(name),'utf8'))
  }
  if (data.precision) data.pairs=formatPairs(data.precision)
  data.transfer=transferReport(JSON.parse(readFileSync(file('validation/transfer.json'))))
  return data
}
