import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { PRESETS } from '../../src/presets.mjs'
import { createEngine } from '../../web/engine.mjs'
import { VIEWS } from '../../web/catalog.mjs'
import { chartCsv,renderTable } from '../../web/util.mjs'
import { records } from '../../tools/records.mjs'

const dev=process.argv.includes('--dev')
const engine=createEngine(records(dev))
let charts=0,pages=0,numbers=0
const csvDigest=createHash('sha256')
for(const p of PRESETS) {
  for(const {id} of VIEWS) {
    try {
      const {model}=engine.run({id,config:p.config,lang:'zh'})
      assert.equal(model.metrics.length,4)
      assert.ok(model.plots.length)
      assert.doesNotMatch(renderTable(model.detail)+JSON.stringify(model.metrics),/NaN|Infinity|undefined/)
      for(const plot of model.plots) {
        const series=plot.type==='grid'?[plot.x,plot.y,...plot.z]:plot.lines.flatMap(l=>[l.x,l.y])
        for(const a of series) {
          assert.ok(a.length>0&&a.every(x=>x===null||Number.isFinite(x)))
          numbers+=a.length
        }
        const csv=chartCsv(plot)
        assert.doesNotMatch(csv,/NaN|Infinity|undefined/)
        csvDigest.update(csv)
        charts++
      }
      pages++
    } catch(e) {
      console.error({experiment:p.id,id})
      throw e
    }
  }
  console.log(p.id,pages,charts)
}
const record={node:process.version,engine:'Node.js',experiments:PRESETS.length,views:VIEWS.length,
  pages,charts,entries:numbers,csvSha256:csvDigest.digest('hex')}
console.log(record)
if (!dev&&process.argv.includes('--save')) writeFileSync('validation/browser/matrix.json',JSON.stringify(record,null,2)+'\n')
