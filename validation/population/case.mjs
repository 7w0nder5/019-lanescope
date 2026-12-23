import { draw } from '../paired/experiment.mjs'
import { simulate } from '../../src/link.mjs'
import { sequenceReceivers } from '../../src/trellis.mjs'
const [id,replica]=process.argv.slice(2).map(Number)
const config=draw(id,replica)
const {data,clock}=simulate(config)
const {ml}=sequenceReceivers(config,data,clock)
console.log(JSON.stringify({config,codes:[...clock.codes],expected:[...data.symbols],
  start:data.trainStart,stop:data.payloadStart,end:data.end,decisions:[...ml.decisions],errors:ml.bitErrors}))
