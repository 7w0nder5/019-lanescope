import { simulate } from '../../src/link.mjs'
import { randomStream,series } from '../../src/math.mjs'
import { draw } from '../paired/experiment.mjs'
import { once } from 'node:events'

const i=Number(process.argv[2])
const config=i===0?{}:draw(50176+i*37,i%2)
const {config:c,data,clock,rx,acquisition}=simulate(config)
const {symbols,aggressor,wave,trainStart,payloadStart,end,timing,tx,pulse}=data
const rng=randomStream(c.seed,4)
const white=series(symbols.length*16,rng.normal)
const arrays={symbols,aggressor,timing:timing.error,white,
  impulse:pulse.impulse,tx,wave,adc:clock.values,
  forward:rx.dfe.eq.forward,feedback:rx.dfe.eq.feedback,
  out:rx.dfe.out,decisions:rx.dfe.decisions,bits:rx.dfe.bits}
const sizes=Object.fromEntries(Object.entries(arrays).map(([k,x])=>[k,x.length]))
const meta={config:c,sizes,trainStart,payloadStart,end,gain:acquisition.gain,phase:acquisition.phase}
process.stdout.write(JSON.stringify(meta)+'\n')
for (const x of Object.values(arrays)) {
  const bytes=Buffer.alloc(x.length*8)
  x.forEach((v,j)=>bytes.writeDoubleLE(v,8*j))
  if (!process.stdout.write(bytes)) await once(process.stdout,'drain')
}
