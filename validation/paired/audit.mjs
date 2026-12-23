import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { BITS,CELLS,CHANNELS,PATHS,COLUMNS,trial } from './experiment.mjs'

const sha=data=>createHash('sha256').update(data).digest('hex')
const root='validation/paired/'
const record=JSON.parse(readFileSync(root+'record.json'))
const summary=JSON.parse(readFileSync(root+'summary.json'))
assert.equal(record.channels,CHANNELS)
assert.equal(record.trials,2*CHANNELS)
assert.equal(record.replayed,record.trials)
assert.ok(Date.parse(record.end)>Date.parse(record.utc))
assert.deepEqual(record.columns,COLUMNS)
assert.equal(Object.keys(record.sha256).length,15)
for (const [name,expected] of Object.entries(record.sha256))
  assert.equal(sha(readFileSync(name,'utf8').replaceAll('\r\n','\n')),expected,name)

const csv=gunzipSync(readFileSync(root+'paired.csv.gz'))
assert.equal(sha(csv),record.csvDigest)
const rows=csv.toString('ascii').trimEnd().split('\n')
assert.equal(rows.shift(),COLUMNS.join(','))
assert.equal(rows.length,record.trials)
const totals=new Array(PATHS.length).fill(0)
const strata=Array.from({length:CELLS},()=>({n:0,sum:0,squares:0,saved:0,added:0,better:0,worse:0}))
let first=0
const replay=process.argv.includes('--full')?1:8191
let witnesses=0,previous
for (const [idx,line] of rows.entries()) {
  const fields=line.split(',').map(Number)
  assert.equal(fields.length,COLUMNS.length)
  assert.ok(fields.every(Number.isSafeInteger))
  const [id,replica,seed,milliDb,clips]=fields
  assert.equal(id,idx>>1)
  assert.equal(replica,idx%2)
  assert.equal(seed,590000000+idx)
  assert.ok(clips>=0 && clips<=BITS/2)
  if (replica) assert.equal(previous,milliDb)
  previous=milliDb
  for (let k=0;k<PATHS.length;k++) {
    const n=fields[5+k]
    assert.ok(n>=0&&n<=BITS)
    totals[k]+=n
  }
  assert.ok(fields[14]>=0 && fields[14]<=BITS/2 && fields[14]<=fields[7])
  assert.ok(fields[15]>=0 && fields[15]<=6)
  const difference=fields[COLUMNS.indexOf('dfe')]-fields[COLUMNS.indexOf('linear')]
  if (!replica) first=difference
  else {
    const r=strata[id%CELLS],d=first+difference
    r.n++
    r.sum+=d
    r.squares+=d*d
    r.added+=Math.max(0,d)
    r.saved+=Math.max(0,-d)
    r.better+=Number(d<0)
    r.worse+=Number(d>0)
  }
  if (idx%replay===0 || idx===rows.length-1) {
    assert.equal(trial(id,replica),line)
    witnesses++
  }
}
assert.equal(summary.bitsPerReceiver,record.trials*BITS)
assert.deepEqual(strata,summary.dfeVsLinear)
PATHS.forEach((name,i)=>{
  assert.equal(summary.receivers[name].errors,totals[i])
  assert.equal(summary.receivers[name].ber,totals[i]/summary.bitsPerReceiver)
})
console.log({rows:rows.length,paths:PATHS.length,recomputed:witnesses,digest:record.csvDigest})
