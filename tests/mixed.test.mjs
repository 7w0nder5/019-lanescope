import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFourPort,mixedMatrix,differential,readNetwork,unwrap,powerGain,diagnostics,bracket,inBand,transmission } from '../src/mixed.mjs'
import { TAU } from '../src/math.mjs'

const close=(x,y,t=1e-11)=>assert.ok(Math.abs(x-y)<t,x+' ≠ '+y)
const path=Array.from({length:16},(_,i)=>[Number([1,4,11,14].includes(i)),0])
const line=path.flat().join(' ')
const text='# GHz S RI R 50\n0 '+line+'\n1 '+line
const network=parseFourPort(text)
const sample=differential(network,'13|24')
test('four-port Touchstone preserves row-major asymmetric values',()=>{
  const csv=Array.from({length:32},(_,i)=>i+1).join(' ')
  const m=parseFourPort('# HZ S RI R 50\n0 '+csv+'\n1 '+csv)
  assert.deepEqual(m.s[0][1],[3,4])
  assert.deepEqual(m.s[1][4],[9,10])
})
test('multi-line and inline comments in a full four-port file',()=>{
  const input=text.replaceAll('1 0','1 ! amplitude\n0')
  assert.deepEqual(parseFourPort(input),network)
})
test('MA and DB convert phase in degrees',()=>{
  for (const [format,value] of [['DB','0'],['MA','1']]) {
    const input=text.replace('RI',format).replace('0 '+line,'0 '+[value,'90',...path.flat().slice(2)].join(' '))
    const {s}=parseFourPort(input)
    close(s[0][0][0],0)
    close(s[0][0][1],1)
  }
})
test('balanced through gives unit differential and common transfer',()=>{
  assert.equal(sample.sweep.referenceOhm,100)
  assert.deepEqual(sample.sweep.s[0],[[0,0],[1,0],[1,0],[0,0]])
  assert.deepEqual(sample.scd21[0],[0,0])
  assert.deepEqual(sample.sdc21[0],[0,0])
  assert.deepEqual(sample.scc21[0],[1,0])
})
test('the explicit pair order changes the modal problem',()=>{
  const other=mixedMatrix(path,'12|34')
  close(other[0][0],-1)
  close(other[4][0],0)
  assert.throws(()=>mixedMatrix(path))
  assert.throws(()=>mixedMatrix(path,'invalid'))
})
test('one missing conductor launches common mode',()=>{
  const single=path.slice()
  single[14]=[0,0]
  const m=mixedMatrix(single,'13|24')
  close(m[4][0],0.5)
  close(m[12][0],0.5)
})
test('modal transformation preserves the Frobenius norm',()=>{
  const entries=path.map((_,i)=>[Math.sin(2*i),Math.cos(17*i)])
  const m=mixedMatrix(entries,'14|23')
  close(Math.hypot(...m.flat()),Math.hypot(...entries.flat()))
})
test('import dispatch requires explicit port count',()=>{
  assert.throws(()=>readNetwork(text,3))
  assert.deepEqual(readNetwork(text,4,'13|24'),sample)
  assert.throws(()=>readNetwork(text,2))
})
test('invalid header or mismatched row count cannot enter the transform',()=>{
  for (const input of [text+' 0',text.replace(' S ',' Y '),text.replace('50','0'),text.replace('RI','XYZ'),text.replace('GHz','radians'),text.replace('1 0','NaN 0'),text.replace('\n1 ','\n0 '),text.replace('RI','DB').replace('1 0','99999 0')])
    assert.throws(()=>parseFourPort(input))
})
test('power-wave singular value detects coherent combining gain',()=>{
  close(powerGain([[1,0],[0,0],[0,0],[0,1]]),1)
  close(powerGain(Array(4).fill([0.6,0])),1.2)
})
test('complex interpolation respects both endpoints and refuses extrapolation',()=>{
  assert.deepEqual(bracket([0,1,2],2),[1,1])
  assert.deepEqual(bracket([0,1,2],0),[0,0])
  assert.deepEqual(inBand(sample.sweep,0.55e9),sample.sweep.s[0])
  assert.throws(()=>inBand(sample.sweep,2e9))
})
const f=Array.from({length:101},(_,k)=>k*1e8)
const delay=1.94e-9
const measured={frequenciesHz:f,s:f.map(hz=>{
  const p=[Math.cos(TAU*hz*delay),-Math.sin(TAU*hz*delay)]
  return [[0,0],p,p,[0,0]]
})}
test('unwrapped phase and central group delay on a lossless line',()=>{
  const d=diagnostics(measured)
  const ph=unwrap(measured.s.map(row=>row[1]))
  ph.forEach((v,i)=>close(v,-TAU*f[i]*delay))
  d.groupDelay.forEach(x=>close(x,delay,1e-20))
  d.reciprocity.forEach(x=>close(x,0))
})
test('bulk-delay removal avoids false inter-bin loss',()=>{
  const h=transmission(measured,10e9)
  close(h.delay,delay,1e-20)
  close(h.at(1.05e9)[0],1)
  close(h.at(1.05e9)[1],0)
  close(h.at(9.5e9)[0],0.5)
  close(h.at(11e9)[0],0)
})
test('low-frequency continuation approaches a real DC value',()=>{
  const small={frequenciesHz:f.slice(1),s:measured.s.slice(1)}
  close(transmission(small,10e9).at(0)[1],0)
})
test('sparse and inadequate bandwidth are separate failures',()=>{
  assert.throws(()=>transmission(measured,25e9))
  assert.throws(()=>transmission(sample.sweep,1e9))
  assert.throws(()=>transmission({frequenciesHz:f.slice(10),s:measured.s.slice(10)},10e9))
})
