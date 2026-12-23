import { randomStream,series,clamp } from './math.mjs'
import { GRAY,LEVELS } from './feedback.mjs'

// MSB-first LFSRs. Each newly shifted bit is the XOR of the indicated
// polynomial terms. A seed selects phase, and the all-zero state is excluded.
const POLYNOMIALS={PRBS7:[7,6],PRBS15:[15,14],PRBS31:[31,28]}
export function bitSource(pattern,seed) {
  if (!Object.hasOwn(POLYNOMIALS,pattern)) throw RangeError('PRBS order')
  const [n,m]=POLYNOMIALS[pattern],mask=2**n-1
  let state=(seed&mask)||1
  return ()=>{
    const bit=state>>>(n-1)
    state=((state<<1)|(bit^((state>>>(m-1))&1)))&mask
    return bit
  }
}

export const symbolIndex = level=>clamp(Math.floor(level/2+2),0,3)
export const sliced = level=>LEVELS[symbolIndex(level)]
export const grayCode = level=>GRAY[symbolIndex(level)]

export function generateSymbols(pattern,length,seed,stream=0) {
  const {uniform}=randomStream(seed,stream)
  if (pattern==='IID') return series(length,()=>LEVELS[Math.floor(uniform()*4)])
  if (pattern==='RUN16') return series(length,i=>LEVELS[Math.floor(i/16)%4])
  if (pattern==='PULSE') return series(length,i=>i%32===0?3:-3)
  const draw=bitSource(pattern,Math.floor(uniform()*2147483648))
  return series(length,()=>[-3,-1,3,1][2*draw()+draw()])
}

export function frame(config,guard=128) {
  const trainStart=guard,payloadStart=trainStart+config.training
  const end=payloadStart+config.count
  const symbols=generateSymbols('IID',end+guard,config.seed,1)
  // Deliberately use an independent payload stream even for IID operation.
  symbols.set(generateSymbols(config.pattern,config.count,config.seed,2),payloadStart)
  const aggressor=generateSymbols('IID',symbols.length,config.seed,3)
  return {symbols,aggressor,trainStart,payloadStart,end}
}

export function txSymbols(symbols,config) {
  const linear=symbols.map(v=>Math.abs(v)===1?v*config.inner:v)
  const main=1-Math.abs(config.pre)-Math.abs(config.post)
  return series(symbols.length,i=>main*linear[i]-config.pre*(linear[i+1]??0)-config.post*(linear[i-1]??0))
}

export function errorBits(expected,actual) {
  if (expected.length!==actual.length) throw RangeError('Symbol alignment')
  const bits=new Uint8Array(2*expected.length)
  for (let i=0;i<expected.length;i++) {
    const mask=grayCode(expected[i])^grayCode(actual[i])
    bits[2*i]=mask>>1
    bits[2*i+1]=mask&1
  }
  return bits
}
