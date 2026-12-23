import test from 'node:test'
import assert from 'node:assert/strict'
import { packPam4,unpackPam4,transmitCoded,interleaveTest,burstTest,overlayErrors } from '../src/coded.mjs'
import { DEFAULTS } from '../src/settings.mjs'
test('serialized bit pairs map to Gray levels and back',()=>{
  const bits=[0,0,0,1,1,1,1,0]
  assert.deepEqual([...packPam4(bits)],[-3,-1,1,3])
  assert.deepEqual(unpackPam4(packPam4(bits)),bits)
  assert.throws(()=>packPam4([1,0,0]))
  assert.throws(()=>unpackPam4([0]))
})
test('uncorrupted codewords at every interleave depth',()=>{
  const results=interleaveTest(219,[])
  assert.ok(results.every(x=>x.recovered===8&&x.residual===0))
})
test('interleaving distributes 32 fully corrupted symbols',()=>{
  const rows=burstTest(42)
  assert.deepEqual(rows.map(x=>x.failures),[1,2,0,0])
  assert.deepEqual(rows[2].rows.map(x=>x.preSymbols),[8,8,8,8,0,0,0,0])
  assert.deepEqual(rows.map(x=>x.inputErrors),[320,320,320,320])
})
test('overlay errors preserve bit addresses across RS symbols',()=>{
  const errors=new Uint8Array(5440)
  errors[0]=errors[9]=errors[10]=errors[5439]=1
  const [r]=overlayErrors(9,errors)
  assert.deepEqual(r.rows[0].positions,[0,1,543])
  assert.equal(r.residual,0)
  assert.throws(()=>overlayErrors(1,[2]))
  assert.throws(()=>burstTest(42,43521))
})
test('physical coded frame uses real payload decisions for all eight words',()=>{
  const r=transmitCoded(DEFAULTS)
  assert.equal(r.bits,43520)
  assert.equal(r.payload,41120)
  assert.equal(r.inputErrors,107)
  assert.equal(r.recovered,8)
  assert.equal(r.residual,0)
  assert.ok(r.rows.every(x=>x.before.some(Boolean)&&x.after.every(v=>v===0)))
})
