import { feedbackChain,modelFromSeed,mismatchedChain } from '../src/feedback.mjs'
import { once } from 'node:events'
for (let seed=0;seed<32768;seed++) {
  const q=modelFromSeed(seed)
  const {raw,ideal,ber,ser,burst,tail}=feedbackChain(q,8)
  const detuned=mismatchedChain(q,q.tap*0.9).ber
  if (!process.stdout.write(JSON.stringify({seed,raw,ideal,ber,ser,burst,tail,detuned})+'\n'))
    await once(process.stdout,'drain')
}
