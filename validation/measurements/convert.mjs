import { readFileSync } from 'node:fs'
import { parseFourPort,mixedMatrix } from '../../src/mixed.mjs'

const network=parseFourPort(readFileSync(0,'utf8'))
const pack=Buffer.alloc(33*8*network.s.length)
let p=0
for (let i=0;i<network.s.length;i++) {
  pack.writeDoubleLE(network.frequenciesHz[i],p)
  p+=8
  for (const [x,y] of mixedMatrix(network.s[i],'13|24')) {
    pack.writeDoubleLE(x,p)
    pack.writeDoubleLE(y,p+8)
    p+=16
  }
}
process.stdout.write(pack)
