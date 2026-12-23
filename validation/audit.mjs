// This audit recomputes each stored witness. It cannot recover unstored seeds
// from a cumulative sum, so it also checks monotonicity and conservation.
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { feedbackChain, modelFromSeed } from '../src/feedback.mjs'
import { total } from '../src/math.mjs'

const read = file => readFileSync(file,'utf8').replaceAll('\r\n','\n')
const digest = data => createHash('sha256').update(data).digest('hex')
const json = file => JSON.parse(read(file))
const columns = ['count','optimistic','benefit','approved','raw','ideal','ber','burst','tail']
const keys = ['raw','ideal','ber','ser','burst','tail']
const close = (a,b,tolerance) => assert.ok(Math.abs(a-b)<tolerance,[a,b,tolerance].join(' / '))

function audit(root,seconds,start,partial) {
  const file=name=>root+'/'+name
  const cfg=json(file('config.json'))
  assert.equal(cfg.seconds,seconds)
  assert.equal(cfg.start,start)
  assert.equal(cfg.threshold,1e-3)
  assert.equal(cfg.workers,6)
  assert.deepEqual(cfg.columns,columns)
  assert.ok(!existsSync(file('failure.json')))
  for (const path of ['validation/chain.cpp','validation/endurance.mjs']) assert.equal(digest(read(path)),cfg.sha256[path])
  const ledger=read(file('minutes.jsonl'))
  const rows=ledger.trimEnd().split('\n').map(row=>JSON.parse(row))
  if (!partial) {
    const end=json(file('result.json'))
    assert.equal(end.marks,Math.floor(seconds/60))
    assert.equal(rows.length,end.marks)
    rows.push(end)
  }
  let prev, maxSeed=0, calls=0, maxTimeError=0, minRate=Infinity, maxRate=0
  const discrepancies=Object.fromEntries(keys.map(k=>[k,0]))
  const diagnostics={delta:0,residual:0,mass:0}
  let maxDrift=0
  for (const [m,row] of rows.entries()) {
    assert.equal(row.seconds,Math.min(seconds,(m+1)*60))
    assert.equal(row.workers.length,cfg.workers)
    const dt=row.elapsed-(prev?.elapsed??0)
    const cpu=row.cpu-(prev?.cpu??0)
    const clock=(Date.parse(row.utc)-Date.parse(cfg.utc))/1000
    maxTimeError=Math.max(maxTimeError,Math.abs(row.elapsed-row.seconds))
    maxDrift=Math.max(maxDrift,Math.abs(clock-row.elapsed))
    assert.ok(dt>0 && cpu>0 && clock>0 && maxTimeError<5 && maxDrift<30)
    assert.ok(cpu/dt>0.25 && cpu/dt<7)
    const count=total(row.workers.map(x=>x.count))
    assert.equal(count,row.count)
    const rate=(count-(prev?.count??0))/dt
    if (row.seconds%60===0) {
      minRate=Math.min(minRate,rate)
      maxRate=Math.max(maxRate,rate)
    }
    for (const [j,w] of row.workers.entries()) {
      const old=prev?.workers[j]
      assert.ok(Number.isSafeInteger(w.count)&&w.count>(old?.count??0)&&w.count%128===0)
      assert.equal(w.bins.length,10)
      assert.equal(w.count,total(w.bins.map(x=>x[0])))
      for (const [idx,bin] of w.bins.entries()) {
        assert.equal(bin.length,columns.length)
        assert.ok(bin.every((x,i)=>Number.isFinite(x)&&x>=(old?.bins[idx][i]??0)))
        assert.ok(bin.slice(0,4).every(Number.isSafeInteger))
        const [n,optimistic,benefit,approved,raw,ideal,ber,burst,tail]=bin
        assert.ok(optimistic+approved<=n && benefit<=n)
        assert.ok(raw<=n&&ideal<=n&&ber<=n&&tail<=n&&burst>=n*(1-1e-10))
      }
      for (const key of Object.keys(diagnostics)) {
        assert.ok(w[key]<1e-11 && w[key]>=(old?.[key]??0))
        diagnostics[key]=Math.max(diagnostics[key],w[key])
      }
      if (old) {
        assert.ok(w.longest.burst>=old.longest.burst)
        assert.ok(w.worst.ber/w.worst.ideal>=old.worst.ber/old.worst.ideal)
      }
      assert.equal(w.last.seed,start+j+(w.count-1)*cfg.workers)
      maxSeed=Math.max(maxSeed,w.last.seed)
      for (const sample of [w.last,w.worst,w.longest]) {
        assert.ok(Number.isSafeInteger(sample.seed)&&sample.seed>=start+j&&sample.seed<=w.last.seed)
        assert.equal((sample.seed-start-j)%cfg.workers,0)
        const actual=feedbackChain(modelFromSeed(sample.seed),8)
        for (const key of keys) {
          const diff=Math.abs(actual[key]-sample[key])
          discrepancies[key]=Math.max(discrepancies[key],diff)
          close(actual[key],sample[key],key==='burst'?1e-10:2e-12)
        }
        calls++
      }
    }
    prev=row
  }
  const bins=prev.workers[0].bins.map((bin,i)=>bin.map((_,k)=>total(prev.workers.map(w=>w.bins[i][k]))))
  const sums=Object.fromEntries(columns.map((key,k)=>[key,total(bins.map(b=>b[k]))]))
  assert.equal(prev.count,sums.count)
  assert.ok(partial||prev.elapsed>=seconds)
  return {root,sha256:digest(ledger),start,maxSeed,started:cfg.utc,ended:prev.utc,seconds:prev.seconds,
    elapsed:prev.elapsed,cpu:prev.cpu,minuteRecords:rows.filter(x=>x.seconds%60===0).length,
    minuteCounts:rows.filter(x=>x.seconds%60===0).map(x=>x.count),
    minRate,maxRate,maxTimeError,maxDrift,calls,discrepancies,diagnostics,columns,bins,sums}
}

const partial=process.argv.includes('--partial')
const control=audit('validation/continuous',18001,19000000,partial)
const main=audit('validation/ten-hours',36001,100000000000,partial)
assert.ok(control.maxSeed<main.start)
if (!partial && process.argv.includes('--save')) writeFileSync('validation/audit.json',JSON.stringify({control,main},null,2)+'\n')
if (partial && process.argv.includes('--preview')) writeFileSync('out/audit.json',JSON.stringify({control,main})+'\n')
for (const {root,minuteRecords,sums,discrepancies,maxDrift} of [main,control])
  console.log({root,minuteRecords,count:sums.count,optimistic:sums.optimistic,discrepancies,maxDrift})
