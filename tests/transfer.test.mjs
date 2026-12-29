import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { transferTrial,transferReport,freezePolicy,DESIGN,END,POWERS } from '../src/transfer.mjs'
import { draw,CELLS } from '../validation/paired/experiment.mjs'
import { simulate } from '../src/link.mjs'
import { sequenceReceivers } from '../src/trellis.mjs'
import { bestScale } from '../src/sequence.mjs'
import { createEngine } from '../web/engine.mjs'

const rows=JSON.parse(readFileSync(new URL('../validation/transfer.json',import.meta.url)))
const report=transferReport(rows)
const close=(x,y,tol=1e-10)=>assert.ok(Math.abs(x-y)<tol,x+' != '+y)

test('disjoint channel IDs freeze the power before evaluating any holdout',()=>{
  assert.equal(rows.length,END)
  assert.equal(report.all.channels,4*CELLS)
  assert.equal(report.design,2*CELLS)
  assert.equal(report.policy.power,.75)
  const altered=structuredClone(rows)
  for(const r of altered.slice(DESIGN)) r.scores.reverse()
  const reversed=transferReport(altered)
  assert.deepEqual(reversed.policy,report.policy)
  assert.notEqual(reversed.all.chosen.delta,report.all.chosen.delta)
  assert.throws(()=>freezePolicy(rows))
  assert.throws(()=>transferReport(rows.slice(1)))
  assert.throws(()=>transferReport(rows.with(DESIGN,rows[0])))
  assert.throws(()=>transferReport(rows.with(0,{...rows[0],scale:0})))
  const tied=rows.slice(0,DESIGN).map(r=>({...r,scores:r.scores.map(()=>r.scores[0])}))
  assert.equal(freezePolicy(tied).power,0)
  assert.equal(bestScale([.25,.5,1,2],[2,2,2,2]),1)
  assert.throws(()=>bestScale([1,-1],[0,1]))
})

test('equal-cell estimates match a sum of all within-cell squared pair distances',()=>{
  for(const [targets,i,j] of [['direct',4,0],['chosen',report.policy.index,0],['versusDirect',report.policy.index,4]]){
    const result=report.all[targets]
    const d=rows.slice(DESIGN).map(({scores:s})=>s[i].gmi-s[j].gmi)
    close(result.delta,d.reduce((a,b)=>a+b)/d.length)
    let squared=0
    for(let cell=0;cell<CELLS;cell++){
      for(let a=0;a<4;a++)for(let b=0;b<a;b++) squared+=(d[cell+a*CELLS]-d[cell+b*CELLS])**2
    }
    close(result.se,Math.sqrt(squared/(4*4*3*CELLS**2)))
    assert.equal(result.better+result.ties+result.worse,d.length)
    close(d[result.worst-DESIGN],Math.min(...d))
    close(d[result.best-DESIGN],Math.max(...d))
    close(report.byRate.reduce((sum,r)=>sum+r[targets].delta,0)/4,result.delta)
  }
})

// Direct Bernoulli log loss and squared error use bit labels independent
// of the implementation's binned reliability and signed-margin routines.
function reference(llr,symbols,scale) {
  const gray={'-3':[0,0],'-1':[0,1],'1':[1,1],'3':[1,0]}
  let sum=0,squared=0
  for(const [i,z] of llr.entries()){
    const y=gray[symbols[i>>1]][i&1]
    const x=scale*z
    sum+=Math.log2(1+Math.exp((2*y-1)*x))
    squared+=(y-1/(1+Math.exp(x)))**2
  }
  return {gmi:2-sum/symbols.length,brier:squared/llr.length}
}
test('separate frame reconstructions agree with uncompressed detector and bit losses',()=>{
  const id=report.all.chosen.worst
  const replay=transferTrial(id)
  const [a,b]=[draw(id,0),draw(id,1)]
  assert.notEqual(a.seed,b.seed)
  assert.deepEqual({...a,seed:b.seed},b)
  const source=simulate(a),target=simulate(b)
  assert.notDeepEqual(source.rx.expected,target.rx.expected)
  const fit=sequenceReceivers(a,source.data,source.clock)
  const test=sequenceReceivers(b,target.data,target.clock)
  assert.deepEqual(replay.fitGmi,[...fit.gmi])
  assert.deepEqual(replay.testGmi,[...test.gmi])
  const row=rows[id]
  assert.equal(fit.gmi[fit.scales.indexOf(row.scale)],Math.max(...fit.gmi))
  for(const [i,power] of POWERS.entries()){
    const control=reference(test.soft.llr,target.rx.expected,row.scale**power)
    for(const k of ['gmi','brier']){
      close(row.scores[i][k],control[k])
      close(row.scores[i][k],replay.row.scores[i][k])
    }
  }
})

test('archive, live replay and CLI report match without exporting the active board',()=>{
  const engine=createEngine({transfer:report})
  const req={id:'transfer',lang:'zh',config:{seed:99},options:{channel:END-1}}
  const {summary}=engine.run(req)
  const run=(id)=>spawnSync(process.execPath,['tools/lab.mjs','transfer',String(id)],{encoding:'utf8'})
  const cli=run(END-1)
  assert.equal(cli.status,0,cli.stderr)
  assert.equal(summary.kind,'validation')
  assert.ok(!('config' in summary))
  const {path,...output}=summary.archive
  assert.equal(path,'validation/transfer.json')
  assert.deepEqual(output,JSON.parse(cli.stdout))
  assert.equal(run(DESIGN-1).status,1)
  assert.throws(()=>engine.run({...req,options:{channel:END}}))
})

test('bitwise gains sum to the paired GMI change even when five errors dominate',()=>{
  for(const id of [report.all.chosen.worst,report.all.chosen.best,END-1]){
    const {trace,row}=transferTrial(id,report.policy.power)
    const change=row.scores[report.policy.index].gmi-row.scores[0].gmi
    close(trace.cumulative.at(-1),change)
    close(trace.rightDelta+trace.wrongDelta,change)
    assert.equal(trace.cumulative.length,2048)
    if(id===705){
      assert.equal(trace.errors,5)
      assert.equal(trace.bit,1435)
      assert.ok(trace.wrongDelta<-.095&&trace.rightDelta>0)
    }
  }
  const {trace}=transferTrial(705,0)
  assert.equal(trace.bit,null)
  assert.ok(trace.cumulative.every(x=>x===0))
  assert.throws(()=>transferTrial(705,Infinity))
})
