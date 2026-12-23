// Select the fractional width on the lower half of the channel IDs.
// All comparisons keep both frames of each channel in the same half.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync,writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { poolContrast } from '../../src/strata.mjs'
import { BITS,CELLS,CHANNELS,COLUMNS } from '../paired/experiment.mjs'

const root=process.argv[2]==='--smoke'?'out/rtl-smoke/':'validation/precision/'
const full=root.startsWith('validation/')
const sha=body=>createHash('sha256').update(body).digest('hex')
const read=name=>JSON.parse(readFileSync(name))
const r=read(root+'record.json')
const f=[8,10,12,13,14,15]
assert.deepEqual(r.fractions,f)
assert.equal(r.frames,full?2*CHANNELS:512)
assert.equal(r.rtlMismatches,0)
assert.equal(r.numericDiscrepancies,0)
assert.deepEqual(r.build.designs.map(row=>row.fraction),f)
assert.deepEqual(r.columns,['frame','stalls',...f.flatMap(n=>['errors'+n,'clipped'+n,'saturated'+n])])
for (const [path,hash] of Object.entries({...r.sources,...r.build.sources})) assert.equal(sha(readFileSync(path)),hash,path)
const original=gunzipSync(readFileSync('validation/paired/paired.csv.gz'))
assert.equal(sha(original),r.csvDigest)
const paired=original.toString().trimEnd().split('\n')
assert.equal(paired.shift(),COLUMNS.join(','))
const archive=readFileSync(root+'precision.csv.gz')
assert.equal(sha(archive),r.archiveSha256)
const csv=gunzipSync(archive)
assert.equal(sha(csv),r.outputSha256)
const lines=csv.toString().trimEnd().split('\n')
assert.equal(lines.shift(),r.columns.join(','))
assert.equal(lines.length,r.frames)
const baseline=f.indexOf(14)
const perFrame=BITS/2+512
const pattern=Array.from({length:113},(_,i)=>{
  let t=i+1
  for (let j=1;j<perFrame;j++) {
    while (t%113<3||t%37===9) t++
    t++
  }
  return t-i-perFrame
})
function empty() {
  return f.map(fraction=>({fraction,errors:0,limitedTaps:0,limitedFrames:0,saturated:0,stalls:0,
    strata:Array.from({length:CELLS},()=>({n:0,sum:0,squares:0,saved:0,added:0,better:0,worse:0}))}))
}
const all=empty(),selection=empty(),holdout=empty()
let first
const check=COLUMNS.indexOf('fixed'),clipped=COLUMNS.indexOf('limited')
for(const [i,line] of lines.entries()){
  const row=line.split(',').map(Number)
  assert.equal(row.length,r.columns.length)
  assert.ok(row.every(x=>Number.isSafeInteger(x)&&x>=0))
  assert.equal(row[0],i)
  assert.equal(row[1],pattern[i%113])
  const obs=paired[i].split(',')
  assert.equal(row[2+3*baseline],Number(obs[check]))
  assert.equal(row[3+3*baseline],Number(obs[clipped]))
  if(i%2===0) first=row
  for (const group of full?[all,i<CHANNELS?selection:holdout]:[all]){
    for(const [k,cell] of group.entries()){
      const j=2+3*k
      const errors=row[j],limited=row[j+1],sat=row[j+2]
      assert.ok(errors<=BITS&&limited<=6&&sat<=BITS/2)
      if (k) assert.ok(limited>=row[j-2])
      cell.errors+=errors
      cell.limitedTaps+=limited
      cell.limitedFrames+=Number(limited>0)
      cell.saturated+=sat
      cell.stalls+=row[1]
      if(i%2===0) continue
      const delta=errors+first[j]-row[2+3*baseline]-first[2+3*baseline]
      const z=cell.strata[(i>>1)%CELLS]
      z.n++
      z.sum+=delta
      z.squares+=delta*delta
      z.added+=Math.max(0,delta)
      z.saved+=Math.max(0,-delta)
      z.better+=Number(delta<0)
      z.worse+=Number(delta>0)
    }
  }
}

function summarize(group,frames){
  const stalls=group[0].stalls
  const rows=group.map(({strata,...s})=>{
    const stats=poolContrast(strata,2*BITS)
    assert.equal(stats.channels,frames/2)
    assert.equal(stats.added-stats.saved,s.errors-group[baseline].errors)
    assert.equal(s.stalls,stalls)
    return {...s,ber:s.errors/(frames*BITS),...stats}
  })
  return {frames,cycles:perFrame*frames+2*frames+stalls,accepted:perFrame*frames,stalls,rows}
}
const whole=summarize(all,r.frames)
const summary={all:whole,totalCycles:whole.cycles*f.length,checkedOutputs:whole.accepted*f.length,
  sha256:r.outputSha256,rtlMismatches:r.rtlMismatches}
if(full){
  summary.selection=summarize(selection,CHANNELS)
  summary.holdout=summarize(holdout,CHANNELS)
  const choose=summary.selection.rows.reduce((x,y)=>x.errors<=y.errors?x:y)
  summary.selected=choose.fraction
  if(process.argv.includes('--save')) writeFileSync(root+'summary.json',JSON.stringify(summary,null,2)+'\n')
  else assert.deepEqual(summary,read(root+'summary.json'))
}
console.log({frames:r.frames,cycles:summary.totalCycles,accepted:summary.checkedOutputs,selected:summary.selected})
console.table(whole.rows.map(({fraction,errors,limitedFrames,delta})=>({fraction,errors,limitedFrames,delta})))
