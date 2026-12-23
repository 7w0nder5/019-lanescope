import { readFileSync } from 'node:fs'
import { readNetwork } from '../../src/mixed.mjs'
import { simulate,summary } from '../../src/link.mjs'
import { hardwareReplay } from '../../src/equalizer.mjs'
import { sequenceReceivers } from '../../src/trellis.mjs'

const settings=JSON.parse(process.argv[2])
const network=readNetwork(readFileSync(0,'utf8'),4,'13|24')
const link=simulate(settings,network)
const {config,data,clock}=link
const {ml,soft}=sequenceReceivers(config,data,clock)
const {fixed,limited}=hardwareReplay(config,data,clock)
const {payloadBits,delayNs,lossDb,risePs,edgeEnergy,acquiredUI,agc,clipped,adc,linear,dfe,genie}=summary(link)
console.log(JSON.stringify({payloadBits,delayNs,lossDb,risePs,edgeEnergy,acquiredUI,agc,clipped,
  adc:adc.bitErrors,linear:linear.bitErrors,dfe:dfe.bitErrors,genie:genie.bitErrors,
  viterbi:ml.bitErrors,bcjr:soft.bitErrors,gmi:soft.gmi,fixed:fixed.bitErrors,limited}))
