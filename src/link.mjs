import { settings } from './settings.mjs'
import { analog,acquire } from './physical.mjs'
import { sampleClock } from './clock.mjs'
import { receivers } from './equalizer.mjs'

export function simulate(input={},network=null) {
  const config=settings(input)
  const data=analog(config,network)
  const acquisition=acquire(data)
  const clock=sampleClock(config,data,acquisition)
  const rx=receivers(config,data,clock)
  return {config,network,data,acquisition,clock,rx}
}

export function retime(link,changes) {
  const allowed=['bits','fullScale','clock','loop','phase','slicer','algorithm','ffe','dfe','ridge','mu','forgetting']
  if (Object.keys(changes).some(k=>!allowed.includes(k))) throw RangeError('Rerun physical front end')
  const {data,acquisition}=link
  const config=settings({...link.config,...changes})
  const clock=sampleClock(config,data,acquisition)
  return {...link,config,clock,rx:receivers(config,data,clock)}
}

export function summary(link) {
  const {config,data,rx,clock,acquisition}=link
  function measure(receiver) {
    const {bitErrors,ber,ser,evm,longest,zeroUpper}=receiver
    return {bitErrors,ber,ser,evm,longest,zeroUpper}
  }
  return {config,measured:Boolean(link.network),payloadBits:config.count*2,
    delayNs:data.pulse.delay*1e9,lossDb:data.pulse.il,risePs:data.pulse.rise,
    edgeEnergy:data.pulse.edgeEnergy,noiseGain:data.pulse.noiseGain,
    acquiredUI:acquisition.phase,agc:acquisition.gain,clipped:clock.clipped,
    adc:measure(rx.adc),linear:measure(rx.linear),dfe:measure(rx.dfe),genie:measure(rx.genie)}
}
