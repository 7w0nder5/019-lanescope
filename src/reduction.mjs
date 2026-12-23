import { total,normalMass } from './math.mjs'
import { LEVELS,bitLoss } from './feedback.mjs'

// Grassmann–Taksar–Heyman elimination uses sums of nonnegative off-diagonal
// entries instead of subtracting a near-unit self-transition. It avoids
// slow alternating power iterations in the large-feedback regime.
export function stateReduction(matrix) {
  const n=matrix.length
  if (!n || matrix.some(row=>row.length!==n||!row.every(x=>x>=0)||Math.abs(total(row)-1)>1e-12))
    throw RangeError('Non-stochastic matrix')
  const a=matrix.map(row=>Float64Array.from(row))
  const sums=new Float64Array(n)
  for (let k=n-1;k>0;k--) {
    const outward=total(a[k].subarray(0,k))
    if (!(outward>0)) throw RangeError('Closed subchain')
    sums[k]=outward
    for (let i=0;i<k;i++) for (let j=0;j<k;j++) a[i][j]+=a[i][k]*(a[k][j]/outward)
  }
  const weights=new Float64Array(n)
  weights[0]=1
  for (let k=1;k<n;k++) {
    for (let j=0;j<k;j++) weights[k]+=weights[j]*a[j][k]
    weights[k]/=sums[k]
    if (weights[k]>1e100) {
      const factor=weights[k]
      for (let j=0;j<=k;j++) weights[j]/=factor
    }
  }
  const mass=total(weights)
  return weights.map(x=>x/mass)
}

export function pairLaw(q,h) {
  const matrix=Array.from({length:16},(_,i)=>{
    const shift=q.bias+q.tap*LEVELS[i>>2]-h*LEVELS[i&3]
    const row=new Float64Array(16)
    for (let x=0;x<4;x++) {
      const u=shift+q.gain*LEVELS[x]
      const z=[-Infinity,...q.b.map(v=>(v-u)/q.sigma),Infinity]
      for (let y=0;y<4;y++) row[x*4+y]=0.25*normalMass(z[y],z[y+1])
    }
    return row
  })
  const pi=stateReduction(matrix)
  const ber=pi.reduce((s,p,i)=>s+p*bitLoss(i>>2,i&3)/2,0)
  const residual=Math.max(...Array.from(pi,(x,i)=>Math.abs(x-pi.reduce((s,v,k)=>s+v*matrix[k][i],0))))
  return {pi,ber,residual}
}
