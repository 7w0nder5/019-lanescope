import { createHardwareState, grayToLevelQ8, stepHardware } from '../../src/hardware.mjs'

const cycles=Number(process.argv[2]??32768)
const seed=Number(process.argv[3]??19019)
if(!Number.isSafeInteger(cycles) || cycles<1 || cycles>1000000) throw new RangeError('cycles must be in [1, 1000000]')
if(!Number.isSafeInteger(seed) || seed<0 || seed>0xffffffff) throw new RangeError('seed must be a uint32')

let randomState=seed>>>0
function random() {
  randomState=(Math.imul(randomState,1664525)+1013904223)>>>0
  return randomState
}

function signedBits(value,width) {
  return BigInt(value<0 ? value+2**width : value)
}

function hex(value,digits) {
  return value.toString(16).padStart(digits,'0')
}

function packInput(frame) {
  let value=BigInt(frame.rstN)|BigInt(frame.inValid)<<1n|BigInt(frame.outReady)<<2n
  value|=signedBits(frame.sampleQ8,16)<<3n
  value|=BigInt(frame.referenceGray)<<19n
  frame.ffeTapsQ14.forEach((tap,index)=>value|=signedBits(tap,16)<<BigInt(21+16*index))
  frame.dfeTapsQ14.forEach((tap,index)=>value|=signedBits(tap,16)<<BigInt(85+16*index))
  return hex(value,30)
}

function packOutput(ports) {
  let value=BigInt(ports.inReady)|BigInt(ports.outValid)<<1n
  value|=signedBits(ports.equalizedQ8,20)<<2n
  value|=signedBits(ports.levelQ8,16)<<22n
  value|=BigInt(ports.gray)<<38n
  value|=BigInt(ports.symbolError)<<40n
  value|=BigInt(ports.bitErrors)<<41n
  value|=BigInt(ports.acceptedCount)<<43n
  value|=BigInt(ports.symbolErrorCount)<<75n
  value|=BigInt(ports.bitErrorCount)<<107n
  value|=BigInt(ports.arithmeticSaturated)<<139n
  return hex(value,35)
}

const normalFfe=[16384,-4096,1024,-512]
const normalDfe=[2048,-1024]
let state=createHardwareState(),source=null,previousLevel=0,serial=0
let accepted=0,consumed=0,stalled=0,resets=0,saturations=0,symbolErrors=0,bitErrors=0
const frames=[],packedInputs=[],packedOutputs=[]
for(let cycle=0;cycle<cycles;cycle++) {
  const rstN=![0,10923,21845].includes(cycle)
  if(!rstN) { source=null; previousLevel=0; resets++ }
  if(rstN && source===null && (random()&15)!==0) {
    const referenceGray=random()&3,level=grayToLevelQ8(referenceGray)
    const stress=serial%4096>=4088 && serial%4096<=4095
    const noise=(random()%65)-32
    const sampleQ8=stress
      ? 32767
      : Math.max(-32768,Math.min(32767,level+Math.round(previousLevel/4)+noise))
    source={sampleQ8,referenceGray,
      ffeTapsQ14:stress?[32767,32767,32767,32767]:normalFfe,
      dfeTapsQ14:stress?[-32768,-32768]:normalDfe,
      level}
  }
  const forcedStall=cycle%257>=249 && cycle%257<=253
  const outReady=!forcedStall && (random()&3)!==0
  const frame={rstN,inValid:source!==null,outReady,
    sampleQ8:source?.sampleQ8??0,referenceGray:source?.referenceGray??0,
    ffeTapsQ14:source?.ffeTapsQ14??normalFfe,dfeTapsQ14:source?.dfeTapsQ14??normalDfe}
  const result=stepHardware(state,frame)
  state=result.state
  if(frame.inValid && !result.ports.inReady) stalled++
  if(result.ports.accepted) {
    accepted++
    symbolErrors+=Number(result.ports.symbolError)
    bitErrors+=result.ports.bitErrors
    saturations+=Number(result.ports.arithmeticSaturated)
    previousLevel=source.level
    serial++
    source=null
  }
  consumed+=Number(result.ports.consumed)
  frames.push(frame)
  packedInputs.push(packInput(frame))
  packedOutputs.push(packOutput(result.ports))
}

process.stdout.write(JSON.stringify({seed,cycles,accepted,consumed,stalled,resets,saturations,
  symbolErrors,bitErrors,frames,packedInputs,packedOutputs}))
