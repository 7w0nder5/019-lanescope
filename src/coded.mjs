import { bitsToSymbols,symbolsToBits,encodeRs544,decodeRs544,classifyRs544Decode,interleaveRs544Codewords,deinterleaveRs544Codewords,injectBitErrors,RS544_514 } from './fec.mjs'
import { analog,acquire } from './physical.mjs'
import { sampleClock } from './clock.mjs'
import { receivers } from './equalizer.mjs'
import { grayCode } from './symbols.mjs'
import { randomStream,total } from './math.mjs'

export function packPam4(bits) {
  if (bits.length%2 || !bits.every(x=>x===0||x===1)) throw RangeError('PAM4 bit pairs')
  const table=[-3,-1,3,1]
  return Float64Array.from({length:bits.length/2},(_,i)=>table[2*bits[2*i]+bits[2*i+1]])
}

export function unpackPam4(symbols) {
  const bits=[]
  for (const value of symbols) {
    if (![1,-1,3,-3].includes(value)) throw RangeError('Hard decisions required')
    const dibit=grayCode(value)
    bits.push(dibit>>1,dibit&1)
  }
  return bits
}

function codebook(seed,words) {
  if (!Number.isSafeInteger(words)||words<1||words>16) throw RangeError('Word count')
  const rng=randomStream(seed,27)
  const messages=Array.from({length:words},()=>Array.from({length:RS544_514.dataSymbols},()=>Math.floor(1024*rng.uniform())))
  const encoded=messages.map(data=>encodeRs544(data))
  return {messages,encoded}
}

function bitDistance(expected,received) {
  let n=0
  for (let i=0;i<expected.length;i++) n+=Number(expected[i]!==received[i])
  return n
}

function decodeBlock(block,bits,book) {
  const words=deinterleaveRs544Codewords({...block,symbols:bitsToSymbols(bits)})
  const rows=words.map((word,i)=>{
    const decoded=decodeRs544(word)
    const verdict=classifyRs544Decode(decoded,book.messages[i])
    const positions=[]
    for (let j=0;j<word.length;j++) if (word[j]!==book.encoded[i][j]) positions.push(j)
    const residual=bitDistance(symbolsToBits(decoded.dataSymbols),symbolsToBits(book.messages[i]))
    return {word:i,positions,preSymbols:positions.length,residual,status:decoded.status,
      corrected:decoded.correctedSymbolCount,degree:decoded.locatorDegree,
      before:decoded.syndromesBefore,after:decoded.syndromesAfter,...verdict}
  })
  const inputErrors=bitDistance(bits,symbolsToBits(block.symbols))
  const residual=total(rows.map(row=>row.residual))
  const payload=words.length*RS544_514.dataSymbols*10
  return {rows,inputErrors,residual,bits:bits.length,payload,preBer:inputErrors/bits.length,postBer:residual/payload,
    failures:rows.filter(row=>row.outcome==='detectedFailure').length,
    miscorrections:rows.filter(row=>row.outcome==='miscorrection').length,
    recovered:rows.filter(row=>row.outcome==='correct').length}
}

// True encode, serialize, Gray map, analog transmission and decode. The
// active TX pattern is replaced by a deterministic encoded payload.
// RS symbols are serialized low bit first. The earlier of each pair
// becomes the high Gray bit of the physical PAM4 symbol.
export function transmitCoded(config,network=null,words=8) {
  const book=codebook(config.seed,words)
  const block=interleaveRs544Codewords(book.encoded,config.depth)
  const bits=symbolsToBits(block.symbols)
  const symbols=packPam4(bits)
  const preset={...config,count:symbols.length}
  const data=analog(preset,network,symbols)
  const acquisition=acquire(data)
  const clock=sampleClock(preset,data,acquisition)
  const {dfe}=receivers(preset,data,clock)
  const received=unpackPam4(dfe.decisions)
  const decoded=decodeBlock(block,received,book)
  if (decoded.inputErrors!==dfe.bitErrors) throw Error('Bit mapping mismatch')
  return {...decoded,errors:dfe.bits,depth:config.depth,words,acquiredUI:acquisition.phase}
}

// Separate controlled experiment. Place the same physical error mask on
// the wire for every depth. No resetting of errors at codeword boundaries.
export function interleaveTest(seed,positions,words=8) {
  const book=codebook(seed,words)
  return [1,2,4,8].map(depth=>{
    const block=interleaveRs544Codewords(book.encoded,depth)
    const bits=injectBitErrors(symbolsToBits(block.symbols),positions)
    return {depth,...decodeBlock(block,bits,book)}
  })
}

export function burstTest(seed,length=320,offset=1000) {
  if (!Number.isInteger(length)||!Number.isInteger(offset)||offset<0||length<0||offset+length>43520)
    throw RangeError('Burst interval')
  return interleaveTest(seed,Array.from({length},(_,i)=>i+offset))
}

export function overlayErrors(seed,errors) {
  if (errors.length>43520||!errors.every(x=>x===0||x===1)) throw RangeError('Error bitmap')
  const positions=[]
  errors.forEach((x,i)=>{if(x) positions.push(i)})
  return interleaveTest(seed,positions)
}
