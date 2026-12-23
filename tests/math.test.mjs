import test from 'node:test'
import assert from 'node:assert/strict'
import { qfunc,inverseQ,normalMass,wilson,zeroLimit,fft,TAU,convolve,realImpulse,series,range,lin,db,mean,rms,describe,percentile,sample,regression,splitMix,randomStream } from '../src/math.mjs'

const near=(x,y,t=1e-12)=>assert.ok(Math.abs(x-y)<t,x+' ≠ '+y)
test('Gaussian survival agrees with normal tables across the split',()=>{
  for (const [z,p] of [[0,0.5],[1,0.15865525393145707],[2.4,0.00819753592459613],[5,2.8665157187919328e-7],[8,6.22096057427174e-16],[20,2.7536241186061556e-89]])
    near(qfunc(z)/p,1,2e-13)
})
test('rare intervals retain small positive probability on both tails',()=>{
  const p=normalMass(10,11)
  near(p/7.61966195820302e-24,1)
  assert.equal(normalMass(-11,-10),p)
  near(normalMass(-Infinity,Infinity),1)
  assert.throws(()=>normalMass(1,-1))
})
test('tail quantiles invert to subnormal-adjacent scales',()=>{
  for(const p of [1e-300,1e-25,1e-15,0.02,0.5,0.84,0.999]) near(qfunc(inverseQ(p))/p,1)
  assert.throws(()=>inverseQ(0))
})
test('zero observed errors retain a positive one-sided limit',()=>{
  near(zeroLimit(10000),0.000299528359776612)
  near(zeroLimit(1),0.95)
  assert.throws(()=>zeroLimit(0))
})
test('Wilson interval respects endpoints and binomial reflection',()=>{
  assert.equal(wilson(0,10)[0],0)
  assert.equal(wilson(10,10)[1],1)
  near(1-wilson(2,10)[0],wilson(8,10)[1])
  assert.throws(()=>wilson(11,10))
})
test('Welford variance remains stable around large offsets',()=>{
  const stats=describe(range(5,1e10))
  near(stats.std,Math.SQRT2)
  assert.equal(stats.mean,1e10+2)
  assert.throws(()=>describe([]))
  assert.throws(()=>describe([1,NaN]))
})
test('voltage gain and RMS use consistent dB conventions',()=>{
  near(lin(db(0.234)),0.234)
  near(rms([-1,1]),1)
  near(mean([-1,1]),0)
})
test('linear interpolation clamps both ends and resolves a quantile',()=>{
  const data=[1,5,6,9]
  near(sample(data,0.25),2)
  near(sample(data,-1),1)
  near(sample(data,10),9)
  near(percentile(data,0.5),5.5)
  assert.throws(()=>percentile([],0.5))
})
test('SplitMix64 initial word uses upper 53 bits',()=>{
  assert.equal(splitMix(0)(),Number(0xe220a8397b1dcdafn>>11n)/2**53)
})
test('independent streams do not depend on draw order',()=>{
  const a=randomStream(255,1),b=randomStream(255,1),c=randomStream(255,2)
  for (let i=0;i<40;i++) {
    assert.equal(a.normal(),b.normal())
    assert.notEqual(a.uniform(),c.uniform())
    b.uniform()
  }
})
test('complex FFT separates positive from negative frequencies',()=>{
  const re=series(64,i=>Math.cos(TAU*i*7/64))
  const im=series(64,i=>Math.sin(TAU*i*7/64))
  fft(re,im)
  near(re[7],64)
  near(re[57],0)
  near(rms(im),0)
})
test('FFT inverse and Parseval on independent random quadratures',()=>{
  const r=randomStream(19)
  const a=series(256,r.normal),b=series(256,r.normal)
  const x=a.slice(),y=b.slice()
  fft(x,y)
  near((rms(x)**2+rms(y)**2)/256,rms(a)**2+rms(b)**2)
  fft(x,y,true)
  x.forEach((v,i)=>near(v,a[i]))
  y.forEach((v,i)=>near(v,b[i]))
})
test('invalid FFT dimensions and aliasing are rejected',()=>{
  assert.throws(()=>fft([1,2,3],[0,0,0]))
  const x=new Float64Array(16)
  assert.throws(()=>fft(x,x))
  assert.throws(()=>fft(x,[]))
})
test('real impulse includes Hermitian interior and single DC, Nyquist',()=>{
  const out=realImpulse([[1,0],[0,-1],[-1,0]])
  out.forEach((v,i)=>near(v,Number(i===1)))
})
test('linear convolution has no wrap into earlier symbols',()=>{
  const x=convolve([2,3,4],[5,6,7,8])
  const expected=[10,27,52,61,52,32]
  x.forEach((v,i)=>near(v,expected[i]))
  assert.equal(x.length,6)
  assert.throws(()=>convolve([],expected))
})
test('online Givens rotations reproduce a quadratic polynomial',()=>{
  const fit=regression(3)
  for(let x=-5;x<=5;x++) fit.push([x*x,x,1],3*x*x+0.125*x-4)
  const {weights,rss,rows}=fit.solve()
  weights.forEach((v,i)=>near(v,[3,0.125,-4][i]))
  near(rss,0)
  assert.equal(rows,11)
})
test('ridge regularization controls collinear regressors',()=>{
  const fit=regression(2,1)
  fit.push([1,1],3)
  const {weights,rss}=fit.solve()
  near(weights[0],1)
  near(weights[1],1)
  near(rss,3)
})
test('least squares refuses an unidentified model',()=>{
  const fit=regression(3)
  fit.push([1,0,0],1)
  assert.throws(()=>fit.push([0],2))
  assert.throws(()=>fit.solve())
})
