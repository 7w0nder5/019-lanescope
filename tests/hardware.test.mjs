import test from 'node:test'
import assert from 'node:assert/strict'
import { HARDWARE_FORMAT, createHardwareState, grayToLevelQ8, runHardware, slicePam4Q8, stepHardware } from '../src/hardware.mjs'

const UNITY=[16384,0,0,0],ZERO_DFE=[0,0]
function frame(overrides={}) {
  return {rstN:true,inValid:true,outReady:true,sampleQ8:0,referenceGray:0,
    ffeTapsQ14:UNITY,dfeTapsQ14:ZERO_DFE,...overrides}
}

test('PAM4 Gray mapping and thresholds are exact',()=>{
  assert.deepEqual([0,1,3,2].map(grayToLevelQ8),[-768,-256,256,768])
  assert.deepEqual([-513,-512,-1,0,511,512].map(slicePam4Q8),[
    {levelQ8:-768,gray:0},{levelQ8:-256,gray:1},{levelQ8:-256,gray:1},
    {levelQ8:256,gray:3},{levelQ8:256,gray:3},{levelQ8:768,gray:2}
  ])
})

test('unity FFE produces a one-cycle registered PAM4 decision',()=>{
  const result=stepHardware(createHardwareState(),frame({sampleQ8:300,referenceGray:3}))
  assert.equal(result.ports.inReady,true)
  assert.equal(result.ports.accepted,true)
  assert.equal(result.ports.outValid,true)
  assert.equal(result.ports.equalizedQ8,300)
  assert.equal(result.ports.levelQ8,256)
  assert.equal(result.ports.gray,3)
  assert.equal(result.ports.symbolError,false)
  assert.equal(result.ports.acceptedCount,1)
})

test('FFE history and DFE decisions use accepted symbols only',()=>{
  let state=createHardwareState()
  let result=stepHardware(state,frame({sampleQ8:768,referenceGray:2,
    ffeTapsQ14:[16384,8192,0,0],dfeTapsQ14:[4096,0]}))
  state=result.state
  result=stepHardware(state,frame({sampleQ8:-256,referenceGray:1,
    ffeTapsQ14:[16384,8192,0,0],dfeTapsQ14:[4096,0]}))
  assert.equal(result.ports.equalizedQ8,-64)
  assert.deepEqual(result.state.sampleHistory,[-256,768,0])
  assert.deepEqual(result.state.decisionHistory,[-256,768])
})

test('backpressure holds output, histories, and counters',()=>{
  const first=stepHardware(createHardwareState(),frame({sampleQ8:256,referenceGray:3}))
  const stalled=stepHardware(first.state,frame({outReady:false,sampleQ8:768,referenceGray:2}))
  assert.equal(stalled.ports.inReady,false)
  assert.equal(stalled.ports.accepted,false)
  assert.equal(stalled.ports.consumed,false)
  assert.deepEqual(stalled.state,first.state)
  const released=stepHardware(stalled.state,frame({outReady:true,sampleQ8:768,referenceGray:2}))
  assert.equal(released.ports.accepted,true)
  assert.equal(released.ports.consumed,true)
  assert.equal(released.ports.acceptedCount,2)
})

test('synchronous reset clears pending output, history, and counts',()=>{
  const active=stepHardware(createHardwareState(),frame({sampleQ8:768,referenceGray:0}))
  const reset=stepHardware(active.state,frame({rstN:false,outReady:false}))
  assert.equal(reset.ports.outValid,false)
  assert.equal(reset.ports.acceptedCount,0)
  assert.deepEqual(reset.state,createHardwareState())
})

test('extreme taps produce real signed saturation',()=>{
  let state=createHardwareState(),saturated=false
  for(let index=0;index<8;index++) {
    const result=stepHardware(state,frame({sampleQ8:32767,referenceGray:2,
      ffeTapsQ14:[32767,32767,32767,32767],dfeTapsQ14:[-32768,-32768]}))
    state=result.state
    saturated||=result.ports.arithmeticSaturated
  }
  assert.equal(saturated,true)
  assert.equal(state.output.equalizedQ8,2**(HARDWARE_FORMAT.outputBits-1)-1)
})

test('symbol and bit counters saturate independently',()=>{
  const state=createHardwareState()
  state.acceptedCount=0xffffffff
  state.symbolErrorCount=0xffffffff
  state.bitErrorCount=0xfffffffe
  state.output.acceptedCount=state.acceptedCount
  state.output.symbolErrorCount=state.symbolErrorCount
  state.output.bitErrorCount=state.bitErrorCount
  const result=stepHardware(state,frame({sampleQ8:-768,referenceGray:2}))
  assert.equal(result.ports.acceptedCount,0xffffffff)
  assert.equal(result.ports.symbolErrorCount,0xffffffff)
  assert.equal(result.ports.bitErrorCount,0xffffffff)
})

test('invalid shapes and values fail explicitly',()=>{
  assert.throws(()=>grayToLevelQ8(4),RangeError)
  assert.throws(()=>slicePam4Q8(2**17),RangeError)
  assert.throws(()=>stepHardware(createHardwareState(),frame({ffeTapsQ14:[1]})),RangeError)
  assert.throws(()=>runHardware(null),RangeError)
})

test('runHardware preserves bubble cycles and accepted ordering',()=>{
  const ports=runHardware([
    frame({rstN:false}),frame({inValid:false}),frame({sampleQ8:-768,referenceGray:0}),
    frame({outReady:false,sampleQ8:768,referenceGray:2}),frame({sampleQ8:768,referenceGray:2})
  ])
  assert.deepEqual(ports.map(item=>item.accepted),[false,false,true,false,true])
  assert.equal(ports.at(-1).acceptedCount,2)
})
