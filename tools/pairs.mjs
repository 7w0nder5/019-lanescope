// Reduce the original per-frame RTL tape once, at build time. Keep the two
// payloads together for inference but attribute clipping on each frame.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { BITS,CELLS,CHANNELS } from '../validation/paired/experiment.mjs'
import { poolContrast } from '../src/strata.mjs'

const read=name=>readFileSync(new URL('../validation/precision/'+name,import.meta.url))
const bucket=()=>({frames:0,a:0,b:0})
const stratum=()=>({n:0,sum:0,squares:0,saved:0,added:0,better:0,worse:0})

export function formatPairs(precision) {
  const csv=gunzipSync(read('precision.csv.gz'))
  assert.equal(createHash('sha256').update(csv).digest('hex'),precision.sha256)
  const lines=csv.toString('ascii').trimEnd().split('\n')
  const {holdout,selected}=precision
  const formats=holdout.rows.map(r=>r.fraction)
  const columns=['frame','stalls',...formats.flatMap(f=>['errors'+f,'clipped'+f,'saturated'+f])]
  assert.equal(lines.shift(),columns.join(','))
  assert.equal(lines.length,CHANNELS*2)
  assert.equal(holdout.frames,CHANNELS)
  const pairs=formats.flatMap((a,i)=>formats.map((b,j)=>({
    a,b,i:2+3*i,j:2+3*j,bins:Array.from({length:4},bucket),cells:Array.from({length:CELLS},stratum)
  })))
  function frame(index) {
    const raw=lines[index].split(',')
    assert.equal(raw.length,columns.length)
    const row=raw.map(Number)
    assert.equal(row[0],index)
    for (let i=2;i<row.length;i+=3) {
      assert.ok(raw[i]!==''&&Number.isSafeInteger(row[i])&&row[i]>=0&&row[i]<=BITS)
      assert.ok(raw[i+1]!==''&&Number.isSafeInteger(row[i+1])&&row[i+1]>=0&&row[i+1]<=6)
    }
    return row
  }
  // Channel IDs in the upper half were not used to choose the format.
  for(let index=CHANNELS;index<lines.length;index+=2) {
    const payloads=[frame(index),frame(index+1)]
    const cell=(index/2)%CELLS
    for (const {i,j,cells,bins} of pairs) {
      let d=0
      for (const row of payloads) {
        const bin=bins[Number(row[i+1]>0)+2*Number(row[j+1]>0)]
        bin.frames++
        bin.a+=row[i]
        bin.b+=row[j]
        d+=row[i]-row[j]
      }
      const s=cells[cell]
      s.n++
      s.sum+=d
      s.squares+=d*d
      s.saved+=Math.max(0,-d)
      s.added+=Math.max(0,d)
      s.better+=Number(d<0)
      s.worse+=Number(d>0)
    }
  }
  const rows=pairs.map(({a,b,i,j,bins,cells})=>{
    const paired=poolContrast(cells,2*BITS)
    const A=holdout.rows[(i-2)/3],B=holdout.rows[(j-2)/3]
    assert.equal(bins.reduce((n,r)=>n+r.frames,0),holdout.frames)
    assert.equal(bins[1].frames+bins[3].frames,A.limitedFrames)
    assert.equal(bins[2].frames+bins[3].frames,B.limitedFrames)
    assert.equal(bins.reduce((n,r)=>n+r.a,0),A.errors)
    assert.equal(bins.reduce((n,r)=>n+r.b,0),B.errors)
    const difference=A.errors-B.errors
    assert.equal(paired.added-paired.saved,difference)
    return {a,b,difference,bins,...paired}
  })
  return {bits:BITS,formats,selected,rows,sha256:precision.sha256}
}
