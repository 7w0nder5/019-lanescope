import { readFileSync,writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { DESIGN,END,transferTrial,transferReport,freezePolicy } from '../src/transfer.mjs'

const path=new URL('./transfer.json',import.meta.url)
const write=process.argv.includes('--write')
const archive=write?null:JSON.parse(readFileSync(path))
const rows=[]
function run(start,end) {
  for(let id=start;id<end;id++){
    const {row}=transferTrial(id)
    if(archive) {
      const saved=archive[id]
      assert.equal(saved.id,id)
      assert.equal(saved.scale,row.scale)
      for(const [j,pair] of row.scores.entries())for(const key of ['gmi','brier'])
        assert.ok(Math.abs(pair[key]-saved.scores[j][key])<1e-10,[id,j,key].join('/'))
    }
    rows.push(row)
    if(rows.length%128===0)console.error('Replayed',rows.length,'channels')
  }
}
run(0,DESIGN)
const policy=freezePolicy(rows)
console.error('Frozen power',policy.power)
run(DESIGN,END)
const report=transferReport(rows)
assert.deepEqual(report.policy,policy)
if(write)writeFileSync(path,'[\n'+rows.map(r=>JSON.stringify(r)).join(',\n')+'\n]\n')
else assert.equal(archive.length,rows.length)
console.log(JSON.stringify(report,null,2))
