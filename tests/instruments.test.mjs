import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createEngine } from '../web/engine.mjs'
import { GROUPS,VIEWS,viewInfo } from '../web/catalog.mjs'
import { records } from '../tools/records.mjs'
import { DEFAULTS,projectJson,readProject } from '../src/settings.mjs'
import { PRESETS,preset } from '../src/presets.mjs'
import { chartCsv,csv,renderTable } from '../web/util.mjs'
const dev=!existsSync('validation/ten-hours/result.json')
const engine=createEngine(records(dev))

function checkPlot(p) {
  assert.ok(p.title&&p.xLabel&&p.yLabel)
  if (p.type==='grid') {
    assert.equal(p.z.length,p.x.length)
    assert.ok(p.z.every(c=>c.length===p.y.length&&c.every(Number.isFinite)))
  } else {
    assert.equal(p.type,'line')
    assert.ok(p.lines.length)
    for (const row of p.lines) {
      assert.ok(row.label&&row.x.length>0)
      assert.ok(row.x.every(Number.isFinite))
      assert.equal(row.x.length,row.y.length)
      assert.ok(row.y.every(v=>v===null||Number.isFinite(v)))
    }
  }
  assert.ok(chartCsv(p).length>10)
}

for(const v of VIEWS) test('Instrument '+v.id+' renders both languages and exports all series',()=>{
  const options={}
  const run=lang=>engine.run({id:v.id,lang,config:DEFAULTS,options}).model
  const zh=run('zh'),en=run('en')
  assert.equal(zh.metrics.length,4)
  assert.equal(zh.plots.length,en.plots.length)
  assert.ok(zh.plots.length>0)
  assert.notEqual(zh.note,en.note)
  for (const r of [zh,en]) {
    structuredClone(r)
    r.plots.forEach(checkPlot)
    assert.ok(r.detail.header.length>=2)
    assert.ok(r.detail.rows.every(row=>row.length===r.detail.header.length))
    const html=renderTable(r.detail)
    assert.doesNotMatch(html,/NaN|Infinity|undefined/)
    assert.doesNotMatch(JSON.stringify(r.metrics),/NaN|Infinity|undefined/)
  }
})
test('validation records export their effective settings independently of live snapshots',()=>{
  for(const v of VIEWS.filter(view=>view.group===6)) {
    const {model,summary}=engine.run({id:v.id,lang:'en',config:DEFAULTS})
    assert.equal(summary.kind,'validation')
    assert.equal(summary.instrument,v.id)
    assert.ok(!('config' in summary)&&!('measured' in summary))
    assert.deepEqual(summary.options,Object.fromEntries(model.options.map(o=>[o.key,o.value])))
    if (v.id==='pairs') {
      assert.equal(summary.archive.contrast.difference,-1355408)
      assert.deepEqual(summary.options,{formatA:12,formatB:14})
    }
  }
})
test('group order and URL fragments form a one-to-one map',()=>{
  assert.equal(new Set(VIEWS.map(v=>v.id)).size,VIEWS.length)
  assert.deepEqual(GROUPS.flatMap(g=>g.items.map(v=>v.id)),VIEWS.map(v=>v.id))
  assert.throws(()=>viewInfo('missing'))
})
test('experiment library has unique settings and no dangling instruments',()=>{
  assert.equal(new Set(PRESETS.map(p=>projectJson(p.config))).size,PRESETS.length)
  assert.equal(new Set(PRESETS.map(p=>p.id)).size,PRESETS.length)
  for(const p of PRESETS) {
    assert.equal(viewInfo(p.view).id,p.view)
    assert.deepEqual(readProject(projectJson(p.config)),p.config)
  }
  assert.throws(()=>preset('missing'))
})
test('CSV quotes and escapes formula-like labels, keeps negative numeric data',()=>{
  const text=csv([['=-1','-0.5',-7,'A "test"']])
  assert.ok(text.includes('"\'=-1"'))
  assert.ok(text.includes('"-0.5","-7"'))
  assert.ok(text.includes('"A ""test"""'))
})
test('table content is escaped for HTML report export',()=>{
  assert.doesNotMatch(renderTable({header:['<test>'],rows:[['<script>']]}),/<script>|<test>/)
})

test('eye, mask and BER tabs report the selected signal path',()=>{
  for(const id of ['eye','contour','mask']){
    const {model}=engine.run({id,lang:'en',config:DEFAULTS})
    assert.deepEqual(model.plots.slice(0,3).map(p=>p.row),[2,0,1])
    for(const plot of model.plots.slice(0,3)){
      const row=model.detail.rows[plot.row]
      assert.equal(row[0],plot.title)
      if(id==='mask'){
        assert.equal(Number(plot.metrics[0].value.replaceAll(',','')),row[4])
      }else{
        assert.equal(Number(plot.metrics[1].value),[1405,33,11][plot.row])
        assert.equal(plot.metrics[0].value,row[2])
        assert.equal(plot.metrics[2].value,row[4])
        assert.equal(plot.metrics[3].value+' UI',row[5])
      }
      if(id==='eye'){
        const worst=Math.min(...plot.openings.map(o=>o.gap))
        assert.equal(Number(plot.metrics[2].value),Number(worst.toFixed(3)))
      }
    }
  }
})
