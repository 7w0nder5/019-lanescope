// Contiguous blocks contain every channel stratum exactly once. Move whole
// blocks so every refit and every evaluation keeps the same factor weights.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { CELLS } from './paired/experiment.mjs'
import { DESIGN, END, POWERS, transferReport } from '../src/transfer.mjs'

const mean=xs=>xs.reduce((sum,x)=>sum+x,0)/xs.length

export function transferSplits(rows) {
  // Validate the original IDs, complete score grid and finite values first.
  const reference=transferReport(rows)
  const blocks=END/CELLS
  if(DESIGN!==2*CELLS||!Number.isInteger(blocks))throw RangeError('Two design blocks required')
  const splits=[]
  for(let a=0;a<blocks;a++) for(let b=a+1;b<blocks;b++){
    const design=[],test=[]
    for(const row of rows){
      const block=Math.floor(row.id/CELLS)
      if(block===a||block===b)design.push(row)
      else test.push(row)
    }
    // Ties select the smaller power just as in the frozen experiment.
    const means=POWERS.map((_,i)=>mean(design.map(r=>r.scores[i].gmi)))
    const selected=means.indexOf(Math.max(...means))
    const delta=i=>mean(test.map(r=>r.scores[selected].gmi-r.scores[i].gmi))
    splits.push({designBlocks:[a,b],power:POWERS[selected],versusUnit:delta(0),versusDirect:delta(POWERS.length-1)})
  }
  if(splits[0].power!==reference.policy.power||splits[0].versusUnit!==reference.all.chosen.delta)
    throw Error('Original split mismatch')
  return splits
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const rows=JSON.parse(readFileSync(new URL('./transfer.json',import.meta.url)))
  console.log(JSON.stringify(transferSplits(rows),null,2))
}
