// Check archived claims without re-running the multi-hour campaigns.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { PRESETS } from '../src/presets.mjs'
import { records } from './records.mjs'
import { VIEWS } from '../web/catalog.mjs'
import { BITS,CHANNELS,PATHS,CELLS } from '../validation/paired/experiment.mjs'

const sha=body=>createHash('sha256').update(body).digest('hex')
const json=name=>JSON.parse(readFileSync(name))
const e=records()
assert.equal(sha(readFileSync('validation/transfer.json')),'a4ca36089ff733dad720ed3053d1632512a65bd8e2f2d8220cc6339f2765a885')
assert.equal(e.transfer.design,256)
assert.equal(e.transfer.policy.power,.75)
assert.equal(e.transfer.all.channels,512)
assert.equal(e.transfer.all.chosen.worse,111)
assert.ok(e.transfer.all.chosen.lo>0 && e.transfer.all.versusDirect.lo<0 && e.transfer.all.versusDirect.hi>0)
const sums=(rows,k)=>rows.reduce((a,r)=>a+r[k],0)
const sumsByKey=(rows,keys)=>Object.fromEntries(keys.map(k=>[k,sums(rows,k)]))
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-12,JSON.stringify([a,b]))
for (const mapping of [e.cosim.sources,e.hardware.sources,e.circuit.sourceHashes,e.circuit.recordHashes])
  for (const [name,expected] of Object.entries(mapping)) assert.equal(sha(readFileSync(name)),expected,name)
assert.equal(e.circuit.status,'pass')
assert.ok(e.circuit.results.ngspiceMaximumComplexError<2e-4)
assert.equal(e.hardware.rtlMismatch+e.hardware.pythonMismatch+e.cosim.mismatches,0)
assert.ok(e.hardware.proof.boundedPassed&&e.hardware.proof.temporalInduction&&e.hardware.synthesis.passed)
assert.equal(e.fec.independentReference.mismatchTotal,0)
assert.ok(e.fixture.jsToScikitRfDeembedMaximumComplexError<1e-12)
assert.equal(e.dsp.maxAbsolute.bits+e.dsp.maxAbsolute.decisions+e.dsp.maxAbsolute.adc,0)
assert.ok(e.dsp.maxAbsolute.wave<1e-9)
assert.equal(e.measurements.complexValues,e.measurements.frequencies*16)
assert.ok(e.measurements.maxReportDeltaDb<=0.005)
const {cases,totals}=e.cosim
assert.deepEqual(cases.map(r=>r.name),[...PRESETS.map(r=>r.id),...e.replays.paths.map(r=>r.file)])
assert.deepEqual(totals,sumsByKey(cases,Object.keys(totals)))
cases.forEach((row,i)=>{
  assert.equal(row.rtl,row.fixed)
  assert.equal(row.cycles,row.stalls+row.payload+row.training+2)
  if (i>=PRESETS.length) assert.equal(row.rtl,e.replays.paths[i-PRESETS.length].fixed)
  else assert.equal(row.payload,PRESETS[i].config.count)
})

for (const r of [e.audit.main,e.audit.control]) {
  const minutes=readFileSync(r.root+'/minutes.jsonl')
  const end=json(r.root+'/result.json')
  const reference=e.reference[r.root.split('/')[1]]
  const rows=minutes.toString().trimEnd().split('\n').map(line=>JSON.parse(line))
  assert.equal(r.sha256,sha(minutes))
  assert.equal(r.calls,reference.rows)
  assert.equal(r.calls,18*(end.marks+1))
  assert.equal(r.sums.count,end.count)
  assert.equal(r.elapsed,end.elapsed)
  assert.deepEqual(r.minuteCounts,rows.map(x=>x.count))
  for (const [i,key] of r.columns.entries()) {
    assert.equal(r.sums[key],r.bins.reduce((sum,bin)=>sum+bin[i],0))
    for (const [b,bin] of r.bins.entries()) assert.equal(bin[i],end.workers.reduce((a,w)=>a+w.bins[b][i],0))
  }
  assert.ok(reference.maxAbsolute.ber<2e-12)
}
assert.equal(e.reference.sweep.rows,32768)
const p=e.paired
const prec=e.precision
assert.equal(prec.rtlMismatches,0)
assert.equal(prec.checkedOutputs,6*2560*p.transmissions)
assert.equal(prec.totalCycles,prec.all.cycles*6)
assert.equal(prec.all.rows.find(r=>r.fraction===14).errors,p.receivers.fixed.errors)
assert.equal(prec.selected,prec.selection.rows.reduce((x,y)=>x.errors<=y.errors?x:y).fraction)
for (const [index,row] of prec.all.rows.entries()){
  for(const key of ['errors','limitedFrames','limitedTaps','saturated','stalls','channels','better','ties','worse'])
    assert.equal(row[key],prec.selection.rows[index][key]+prec.holdout.rows[index][key])
}
const {population:u,exact:q}=e
for(const filename of ['repeat','third']){
  const repeat=json('validation/population/'+filename+'.json')
  assert.equal(repeat.workers,filename==='repeat'?2:3)
  for (const key of Object.keys(u)) if (!['utc','end','seconds','workers'].includes(key)) assert.deepEqual(repeat[key],u[key])
}
for (const [name,expected] of Object.entries(u.sources)) assert.equal(sha(readFileSync(name)),expected,name)
assert.equal(u.archiveCsvSha256,json('validation/paired/record.json').csvDigest)
assert.equal(u.frames,p.transmissions)
assert.equal(u.fields,16*u.frames)
assert.equal(u.differentRows,1)
assert.equal(u.mismatches,1)
assert.equal(u.differences.viterbi,1)
assert.equal(q.optima,2)
assert.ok(q.jsOptimal&&q.independentOptimal)
assert.equal(sha(readFileSync('validation/population/trace.json')),q.traceSha256)
assert.deepEqual(q.bitErrors,[1062,1064])
assert.deepEqual(u.examples,[{frame:q.channel*2+q.replica,field:'viterbi',original:q.jsErrors,independent:q.independentErrors}])
for (const key of PATHS) assert.equal(u.sums[key],p.receivers[key].errors+(key==='viterbi'?q.independentErrors-q.jsErrors:0))
assert.deepEqual(p.paths,PATHS)
assert.equal(p.channels,CHANNELS)
assert.equal(p.transmissions,CHANNELS*2)
assert.equal(p.bitsPerReceiver,BITS*CHANNELS*2)
assert.equal(p.stratumMeans.length,CELLS)
assert.equal(sums(p.lossBins,'n'),CHANNELS)
for(const [i,key] of PATHS.entries()) {
  const r=p.receivers[key],v=r.pairedVsDfe
  assert.equal(v.better+v.ties+v.worse,CHANNELS)
  close(v.meanDelta,r.ber-p.receivers.dfe.ber)
  close(r.ber,sums(p.stratumMeans,i)/CELLS)
  close(r.ber,p.lossBins.reduce((sum,row)=>sum+row.n*row.ber[i],0)/CHANNELS)
}

const html=readFileSync('docs/index.html')
const browser=json('validation/browser/results.json')
const flows=json('validation/browser/flows.json')
const matrix=json('validation/browser/matrix.json')
for (const r of [browser,flows]) {
  assert.equal(r.engine,'Microsoft Edge')
  assert.equal(r.offline,true)
  assert.equal(r.sha256,sha(html))
}
assert.equal(flows.errors.length,0)
assert.equal(Object.keys(flows.exportedBytes).length,10)
assert.equal(browser.totalViews,VIEWS.length*4)
assert.equal(browser.totalPlots,sums(browser.runs,'plots'))
for (const r of browser.runs) {
  assert.equal(r.overflows.length+r.errors+r.externalRequests,0)
  assert.deepEqual(r.checks.map(x=>x.id),VIEWS.map(x=>x.id))
  assert.equal(r.plots,sums(r.checks,'plots'))
}
assert.equal(matrix.pages,PRESETS.length*VIEWS.length)
assert.equal(matrix.charts,browser.runs[0].plots*PRESETS.length)
const inventory=readFileSync('tools/distribution.txt','utf8').trim().split('\n')
assert.equal(new Set(inventory).size,inventory.length)
for (const name of readdirSync('docs/media')) assert.ok(inventory.includes('docs/media/'+name))
console.log({links:cases.length,channels:p.channels,models:e.audit.main.sums.count,pages:matrix.pages,
  plots:browser.totalPlots,sha256:sha(html)})
