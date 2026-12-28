import { boardSweep } from './physical.mjs'
import { writeTouchstone } from './touchstone.mjs'
import { grayCode } from './symbols.mjs'
import { summary } from './link.mjs'
import { hardwareReplay } from './equalizer.mjs'
import { receiveSequence,calibrationSplit } from './sequence.mjs'

export const TRACE_HEADERS=Object.freeze([
  'symbol','tx','tx_gray','tx_ffe','phase_error_ui','correction_ui','rx_before_adc',
  'adc_code','adc_level','ffe_level','dfe_level','decision','gray','msb_error','lsb_error','oracle'
])

export function payloadCsv(link) {
  const {data,rx,clock,config}=link
  const rows=[TRACE_HEADERS.join(',')]
  for (let i=0;i<config.count;i++) {
    const j=i+data.payloadStart
    const row=[i,rx.expected[i],grayCode(rx.expected[i]),data.tx[j],clock.phaseError[j],clock.command[j],
      clock.unquantized[j],clock.codes[j],clock.values[j],rx.linear.out[i],rx.dfe.out[i],rx.dfe.decisions[i],
      grayCode(rx.dfe.decisions[i]),rx.dfe.bits[2*i],rx.dfe.bits[2*i+1],rx.genie.decisions[i]]
    rows.push(row.join(','))
  }
  return rows.join('\r\n')+'\r\n'
}

export function channelFile(link) {
  const sweep=link.network?.sweep??boardSweep(link.config)
  return writeTouchstone(sweep,{unit:'Hz',format:'RI',precision:17})
}

export function equalizerFile(link) {
  const {config,data,clock,rx}=link
  const fixed=hardwareReplay(config,data,clock)
  const eq=rx.dfe.eq
  return {
    version:1,seed:config.seed,
    receiver:{algorithm:config.algorithm,delay: eq.delay,forward:[...eq.forward],feedback:[...eq.feedback],
      slicerOffset:config.slicer,trainingRows:eq.rows,subtractFeedback:true},
    hardware:{delay:fixed.eq.delay,ffeTapsQ14:fixed.ffeTapsQ14,dfeTapsQ14:fixed.dfeTapsQ14,
      clipped:fixed.limited,referenceGrayOrder:[0,1,3,2],trainingRows:fixed.eq.rows,subtractFeedback:true}
  }
}

export function fullSummary(link) {
  const {config,data,clock}=link
  const hw=hardwareReplay(config,data,clock)
  const result=receiveSequence(config,data,clock)
  const {ml,soft}=result
  const {split,fitEnd,guard,scale,baseline,calibrated}=calibrationSplit(result,link.rx.expected)
  const take=r=>({bitErrors:r.bitErrors,ber:r.ber,ser:r.ser,longest:r.longest})
  return {...summary(link),viterbi:take(ml),bcjr:{...take(soft),gmi:soft.gmi,brier:soft.brier},
    calibration:{split,fitEnd,guard,scale,baseline,calibrated},
    hardware:{...take(hw.fixed),float:take(hw.floating),coefficientClips:hw.limited,saturations:hw.saturations}}
}

// Binary transfer for a recorded ADC stream. Little-endian and no padding.
// Receiver symbols follow the ADC codes in a separate signed byte plane.
export function adcCapture(link) {
  const {config:c,data,clock}=link
  const n=c.count
  const buffer=new ArrayBuffer(32+3*n)
  const view=new DataView(buffer)
  view.setUint32(0,0x4c534331,false) // ASCII LSC1
  view.setUint32(4,n,true)
  view.setUint32(8,c.bits,true)
  view.setUint32(12,c.seed,true)
  view.setFloat64(16,c.rate*1e9,true)
  view.setFloat64(24,c.fullScale,true)
  for (let i=0;i<n;i++) {
    view.setUint16(32+2*i,clock.codes[data.payloadStart+i],true)
    view.setInt8(32+2*n+i,data.symbols[data.payloadStart+i])
  }
  return new Uint8Array(buffer)
}

export function readCapture(bytes) {
  if (!(bytes instanceof Uint8Array)||bytes.length<32) throw RangeError('Capture header')
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if (view.getUint32(0,false)!==0x4c534331) throw RangeError('Expected LSC1 capture')
  const n=view.getUint32(4,true),bits=view.getUint32(8,true),seed=view.getUint32(12,true)
  const rateHz=view.getFloat64(16,true),fullScale=view.getFloat64(24,true)
  if (n===0||n>16384 || bits<3||bits>12 || !Number.isFinite(rateHz) || rateHz<=0 ||
      !Number.isFinite(fullScale)||fullScale<=0||bytes.length!==32+3*n) throw RangeError('Capture extent')
  const codes=new Uint16Array(n),symbols=new Int8Array(n)
  const values=new Float64Array(n)
  for (let i=0;i<n;i++) {
    codes[i]=view.getUint16(32+2*i,true)
    symbols[i]=view.getInt8(32+2*n+i)
    if (codes[i]>=2**bits || ![-3,-1,1,3].includes(symbols[i])) throw RangeError('Capture sample')
    values[i]=(codes[i]+0.5)*(2*fullScale/2**bits)-fullScale
  }
  return {bits,seed,rateHz,fullScale,codes,symbols,values}
}

export function artifact(link,kind) {
  if (kind==='wire') return {ext:'csv',type:'text/csv',data:payloadCsv(link)}
  if (kind==='sweep') return {ext:'s2p',type:'text/plain',data:channelFile(link)}
  if (kind==='capture') return {ext:'lsc',type:'application/octet-stream',data:adcCapture(link)}
  if (kind==='taps') return {ext:'json',type:'application/json',data:JSON.stringify(equalizerFile(link),null,2)+'\n'}
  throw RangeError('Unknown artifact type')
}
