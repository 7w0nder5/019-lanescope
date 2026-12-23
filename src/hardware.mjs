export const HARDWARE_FORMAT=Object.freeze({
  ffeTaps:4,
  dfeTaps:2,
  sampleBits:16,
  sampleFractionBits:8,
  coefficientBits:16,
  coefficientFractionBits:14,
  outputBits:18,
  countBits:32,
  pipelineLatency:1,
  levelsQ8:Object.freeze([-768,-256,256,768]),
  gray:Object.freeze([0,1,3,2])
})

const MAX_COUNT=2**HARDWARE_FORMAT.countBits-1
const OUTPUT_MIN=-(2**(HARDWARE_FORMAT.outputBits-1))
const OUTPUT_MAX=2**(HARDWARE_FORMAT.outputBits-1)-1

function integer(value,label,min,max) {
  if(!Number.isSafeInteger(value) || value<min || value>max)
    throw new RangeError(`${label} must be an integer in [${min}, ${max}]`)
  return value
}

function boolean(value,label) {
  if(typeof value!=='boolean') throw new RangeError(`${label} must be boolean`)
  return value
}

function exactKeys(value,keys,label) {
  if(value===null || typeof value!=='object' || Array.isArray(value))
    throw new RangeError(`${label} must be an object`)
  const actual=Object.keys(value).sort(),expected=[...keys].sort()
  if(actual.length!==expected.length || actual.some((key,index)=>key!==expected[index]))
    throw new RangeError(`${label} fields must be ${expected.join(', ')}`)
}

function vector(value,length,label,min,max) {
  if(value===null || value===undefined || typeof value[Symbol.iterator]!=='function')
    throw new RangeError(`${label} must be iterable`)
  const result=Array.from(value)
  if(result.length!==length) throw new RangeError(`${label} must contain exactly ${length} values`)
  return result.map((entry,index)=>integer(entry,`${label}[${index}]`,min,max))
}

function roundNearestAway(numerator,shift) {
  const scale=2**shift,magnitude=Math.abs(numerator)
  const rounded=Math.floor((magnitude+scale/2)/scale)
  return numerator<0 ? -rounded : rounded
}

function saturate(value,min,max) {
  return {value:Math.max(min,Math.min(max,value)),saturated:value<min||value>max}
}

function countAdd(value,increment) {
  return Math.min(MAX_COUNT,value+increment)
}

function zeroOutput(counts={acceptedCount:0,symbolErrorCount:0,bitErrorCount:0}) {
  return {
    equalizedQ8:0,
    levelQ8:0,
    gray:0,
    symbolError:false,
    bitErrors:0,
    acceptedCount:counts.acceptedCount,
    symbolErrorCount:counts.symbolErrorCount,
    bitErrorCount:counts.bitErrorCount,
    arithmeticSaturated:false
  }
}

export function grayToLevelQ8(gray) {
  const code=integer(gray,'gray',0,3)
  return [-768,-256,768,256][code]
}

export function slicePam4Q8(value) {
  const sample=integer(value,'value',OUTPUT_MIN,OUTPUT_MAX)
  if(sample<-512) return {levelQ8:-768,gray:0}
  if(sample<0) return {levelQ8:-256,gray:1}
  if(sample<512) return {levelQ8:256,gray:3}
  return {levelQ8:768,gray:2}
}

export function createHardwareState() {
  return {
    sampleHistory:[0,0,0],
    decisionHistory:[0,0],
    acceptedCount:0,
    symbolErrorCount:0,
    bitErrorCount:0,
    outValid:false,
    output:zeroOutput()
  }
}

function checkedState(state) {
  exactKeys(state,['sampleHistory','decisionHistory','acceptedCount','symbolErrorCount','bitErrorCount','outValid','output'],'state')
  const sampleHistory=vector(state.sampleHistory,3,'state.sampleHistory',-32768,32767)
  const decisionHistory=vector(state.decisionHistory,2,'state.decisionHistory',-768,768)
  const acceptedCount=integer(state.acceptedCount,'state.acceptedCount',0,MAX_COUNT)
  const symbolErrorCount=integer(state.symbolErrorCount,'state.symbolErrorCount',0,MAX_COUNT)
  const bitErrorCount=integer(state.bitErrorCount,'state.bitErrorCount',0,MAX_COUNT)
  const outValid=boolean(state.outValid,'state.outValid')
  exactKeys(state.output,['equalizedQ8','levelQ8','gray','symbolError','bitErrors','acceptedCount','symbolErrorCount','bitErrorCount','arithmeticSaturated'],'state.output')
  const output={
    equalizedQ8:integer(state.output.equalizedQ8,'state.output.equalizedQ8',OUTPUT_MIN,OUTPUT_MAX),
    levelQ8:integer(state.output.levelQ8,'state.output.levelQ8',-768,768),
    gray:integer(state.output.gray,'state.output.gray',0,3),
    symbolError:boolean(state.output.symbolError,'state.output.symbolError'),
    bitErrors:integer(state.output.bitErrors,'state.output.bitErrors',0,2),
    acceptedCount:integer(state.output.acceptedCount,'state.output.acceptedCount',0,MAX_COUNT),
    symbolErrorCount:integer(state.output.symbolErrorCount,'state.output.symbolErrorCount',0,MAX_COUNT),
    bitErrorCount:integer(state.output.bitErrorCount,'state.output.bitErrorCount',0,MAX_COUNT),
    arithmeticSaturated:boolean(state.output.arithmeticSaturated,'state.output.arithmeticSaturated')
  }
  return {sampleHistory,decisionHistory,acceptedCount,symbolErrorCount,bitErrorCount,outValid,output}
}

function checkedInput(input) {
  exactKeys(input,['rstN','inValid','outReady','sampleQ8','referenceGray','ffeTapsQ14','dfeTapsQ14'],'input')
  return {
    rstN:boolean(input.rstN,'input.rstN'),
    inValid:boolean(input.inValid,'input.inValid'),
    outReady:boolean(input.outReady,'input.outReady'),
    sampleQ8:integer(input.sampleQ8,'input.sampleQ8',-32768,32767),
    referenceGray:integer(input.referenceGray,'input.referenceGray',0,3),
    ffeTapsQ14:vector(input.ffeTapsQ14,4,'input.ffeTapsQ14',-32768,32767),
    dfeTapsQ14:vector(input.dfeTapsQ14,2,'input.dfeTapsQ14',-32768,32767)
  }
}

function calculate(state,input) {
  const samples=[input.sampleQ8,...state.sampleHistory]
  let numerator=0
  for(let index=0;index<HARDWARE_FORMAT.ffeTaps;index++)
    numerator+=samples[index]*input.ffeTapsQ14[index]
  for(let index=0;index<HARDWARE_FORMAT.dfeTaps;index++)
    numerator-=state.decisionHistory[index]*input.dfeTapsQ14[index]
  const rounded=roundNearestAway(numerator,HARDWARE_FORMAT.coefficientFractionBits)
  const equalized=saturate(rounded,OUTPUT_MIN,OUTPUT_MAX)
  const decision=slicePam4Q8(equalized.value)
  const symbolError=decision.gray!==input.referenceGray
  const xor=decision.gray^input.referenceGray
  const bitErrors=(xor&1)+((xor>>>1)&1)
  const counts={
    acceptedCount:countAdd(state.acceptedCount,1),
    symbolErrorCount:countAdd(state.symbolErrorCount,Number(symbolError)),
    bitErrorCount:countAdd(state.bitErrorCount,bitErrors)
  }
  return {
    output:{equalizedQ8:equalized.value,levelQ8:decision.levelQ8,gray:decision.gray,
      symbolError,bitErrors,...counts,arithmeticSaturated:equalized.saturated},
    counts,
    sampleHistory:[input.sampleQ8,state.sampleHistory[0],state.sampleHistory[1]],
    decisionHistory:[decision.levelQ8,state.decisionHistory[0]]
  }
}

export function stepHardware(state,input) {
  const current=checkedState(state),frame=checkedInput(input)
  const inReady=!current.outValid || frame.outReady
  const consumed=frame.rstN && current.outValid && frame.outReady
  if(!frame.rstN) {
    const reset=createHardwareState()
    return {state:reset,ports:{inReady,accepted:false,consumed:false,outValid:false,...reset.output}}
  }
  if(!inReady)
    return {state:current,ports:{inReady,accepted:false,consumed:false,outValid:current.outValid,...current.output}}
  if(!frame.inValid) {
    const output=zeroOutput(current)
    const next={...current,outValid:false,output}
    return {state:next,ports:{inReady,accepted:false,consumed,outValid:false,...output}}
  }
  const result=calculate(current,frame)
  const next={sampleHistory:result.sampleHistory,decisionHistory:result.decisionHistory,
    ...result.counts,outValid:true,output:result.output}
  return {state:next,ports:{inReady,accepted:true,consumed,outValid:true,...result.output}}
}

export function runHardware(frames) {
  if(frames===null || frames===undefined || typeof frames[Symbol.iterator]!=='function')
    throw new RangeError('frames must be iterable')
  let state=createHardwareState()
  const ports=[]
  for(const frame of frames) {
    const result=stepHardware(state,frame)
    state=result.state
    ports.push(result.ports)
  }
  return ports
}
