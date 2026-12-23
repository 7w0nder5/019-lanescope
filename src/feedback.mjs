import { dot, normalMass, total, splitMix, randomStream, series, qfunc } from './math.mjs'

export const LEVELS = Object.freeze([-3,-1,1,3])
export const GRAY = Object.freeze([0,1,3,2])
export const bitLoss = (x,y) => {
  const m=GRAY[x]^GRAY[y]
  return (m&1)+(m>>1)
}
export const decide = (u,b) => u<b[0] ? 0 : u<b[1] ? 1 : u<b[2] ? 2 : 3

export function modelFromSeed(seed) {
  if (!Number.isSafeInteger(seed) || seed<0) throw RangeError('Model seed')
  const u=splitMix(seed)
  return {
    gain:0.9+0.2*u(),
    tap:0.05+0.93*u(),
    sigma:0.18+0.34*u(),
    bias:0.5*u()-0.25,
    b:[-2,0,2].map(v=>v+0.36*u()-0.18)
  }
}

function validateModel(q) {
  if (!Array.isArray(q.b) || q.b.length!==3 || ![q.tap,q.bias,q.gain,q.sigma,...q.b].every(Number.isFinite)
      || q.gain<=0 || q.sigma<=0 || q.b[0]>=q.b[1] || q.b[1]>=q.b[2]) throw RangeError('PAM4 parameters')
}

function conditional(q,shift,x) {
  const u=q.gain*LEVELS[x]+q.bias+shift
  const t=[-Infinity,...q.b.map(v=>(v-u)/q.sigma),Infinity]
  return LEVELS.map((_,y)=>normalMass(t[y],t[y+1]))
}

function rowProduct(vector,matrix) {
  const next=new Float64Array(vector.length)
  for (let i=0;i<vector.length;i++) {
    const row=matrix[i]
    for (let j=0;j<vector.length;j++) next[j]+=vector[i]*row[j]
  }
  return next
}

function invariant(matrix,start) {
  let pi=Float64Array.from(start)
  for (let i=0;i<6000;i++) {
    const next=rowProduct(pi,matrix)
    let delta=0,relative=0
    const scale=1/total(next)
    for (let k=0;k<next.length;k++) {
      next[k]*=scale
      delta=Math.max(delta,Math.abs(next[k]-pi[k]))
      relative=Math.max(relative,Math.abs(next[k]-pi[k])/Math.max(1e-120,next[k]))
    }
    if (delta<2e-15 && relative<5e-13) return {pi:next,iterations:i+1,residual:delta}
    pi=next
  }
  throw RangeError('Stationary distribution failed to converge')
}

// State is the previous decision error in level steps. Conditional on the
// current symbol, both the Gray reward and the next state are deterministic
// inside each slicer interval. Symbols are independent and equiprobable.
export function feedbackChain(q,tailLength=48) {
  validateModel(q)
  if (!Number.isInteger(tailLength)||tailLength<8||tailLength>1024) throw RangeError('Tail length')
  const transition=[],loss=[],events=[]
  for (let i=-3;i<=3;i++) {
    const row=new Float64Array(7),arcs=[]
    let cost=0
    for (let x=0;x<4;x++) {
      const f=conditional(q,-2*q.tap*i,x)
      for (let y=0;y<4;y++) {
        const bits=bitLoss(x,y)
        const to=3+y-x,p=f[y]/4
        row[to]+=p
        cost+=p*bits/2
        arcs.push({to,p,bits})
      }
    }
    transition.push(row)
    events.push(arcs)
    loss.push(cost)
  }
  const {pi,iterations,residual}=invariant(transition,[0,0,0,1,0,0,0])
  let raw=0
  for (const previous of LEVELS) for (let x=0;x<4;x++) {
    const f=conditional(q,q.tap*previous,x)
    for (let y=0;y<4;y++) raw+=f[y]*bitLoss(x,y)/32
  }
  const ser=total(pi.subarray(0,3))+total(pi.subarray(4))
  const entry=Float64Array.from(transition[3])
  entry[3]=0
  const startRate=total(entry)
  if (!(startRate>0 && pi[3]>0)) throw RangeError('No representable renewal')
  let alive=entry.map(v=>v/startRate)
  const survival=[]
  // Sum survival, rather than dividing the stationary error by a tiny entry rate.
  let burst=0
  for (let i=0;i<8192;i++) {
    const p=total(alive)
    if (i<tailLength) survival.push(p)
    burst+=p
    if (p<1e-16 && i>=tailLength) break
    if (i===8191) throw RangeError('Burst duration out of range')
    alive=rowProduct(alive,transition)
    alive[3]=0
  }
  return {raw,ideal:loss[3],ber:dot(pi,loss),ser,burst,tail:survival[7],survival,
    startRate,transition,events,loss,pi,iterations,residual}
}

// If cancellation differs from the channel tap, the signed error alone
// is insufficient. Retain the transmitted and decided symbols separately.
export function mismatchedChain(q,feedback) {
  validateModel(q)
  if (!Number.isFinite(feedback)) throw RangeError('Feedback')
  const matrix=Array.from({length:16},(_,i)=>{
    const shift=q.tap*LEVELS[i>>2]-feedback*LEVELS[i&3]
    return LEVELS.flatMap((_,x)=>conditional(q,shift,x).map(p=>p/4))
  })
  const {pi,iterations}=invariant(matrix,series(16,i=>(i>>2)===(i&3)?0.25:0))
  let errors=0,ser=0
  for (let i=0;i<16;i++) {
    errors+=pi[i]*bitLoss(i>>2,i&3)
    if ((i>>2)!==(i&3)) ser+=pi[i]
  }
  return {matrix,pi,iterations,ber:errors/2,ser}
}

// Distribution of bit errors over a contiguous block in stationarity.
// The last column aggregates counts > budget. No specific code is assumed.
export function blockRisk(chain,symbols,budget) {
  if (!Number.isInteger(symbols)||symbols<1||symbols>4096||!Number.isInteger(budget)||budget<0||budget>128)
    throw RangeError('Block dimensions')
  const cols=budget+2
  let state=new Float64Array(7*cols),next=state.slice()
  for (let i=0;i<7;i++) state[i*cols]=chain.pi[i]
  for (let n=0;n<symbols;n++) {
    next.fill(0)
    for (let i=0;i<7;i++) {
      for (const {to,p,bits} of chain.events[i]) {
        for (let k=0;k<cols;k++) next[to*cols+Math.min(k+bits,cols-1)]+=state[i*cols+k]*p
      }
    }
    const old=state
    state=next
    next=old
  }
  const pmf=series(cols,k=>total(series(7,i=>state[i*cols+k])))
  // Same marginal bit probability, independent Bernoulli null model.
  const iid=new Float64Array(cols)
  iid[0]=1
  for (let i=0;i<2*symbols;i++) {
    iid[cols-1]+=iid[cols-2]*chain.ber
    for (let k=cols-2;k>0;k--) iid[k]+=chain.ber*(iid[k-1]-iid[k])
    iid[0]*=1-chain.ber
  }
  return {pmf,iid,exceed:pmf.at(-1),independent:iid.at(-1)}
}

export function simulateFeedback(q,n,seed) {
  validateModel(q)
  if (!Number.isSafeInteger(n)||n<1||n>1e8) throw RangeError('Symbol count')
  const random=randomStream(seed,39)
  let previous=0,errors=0,wrong=0,streak=0,longest=0
  const counts=new Uint32Array(7),bursts=new Uint32Array(32)
  for (let i=0;i<n;i++) {
    const x=Math.floor(random.uniform()*4)
    const y=decide(q.gain*LEVELS[x]+q.bias-2*q.tap*previous+q.sigma*random.normal(),q.b)
    previous=y-x
    counts[3+previous]++
    errors+=bitLoss(x,y)
    if (previous) {
      wrong++
      longest=Math.max(longest,++streak)
    } else if (streak) {
      bursts[Math.min(31,streak-1)]++
      streak=0
    }
  }
  return {n,ber:errors/(2*n),ser:wrong/n,errors,wrong,counts,bursts,longest,rightCensored:streak}
}

// Estimate a rare error using a regenerative cycle conditioned on a first
// error. Draw its symbol pair from the exact conditional law. Further decisions use natural
// noise. Each draw is one complete error run plus its terminating decision.
export function rareBursts(q,n,seed) {
  validateModel(q)
  if (!Number.isInteger(n)||n<32||n>1e6) throw RangeError('Cycle count')
  const entries=[]
  let mass=0
  for (let x=0;x<4;x++) {
    const f=conditional(q,0,x)
    for (let y=0;y<4;y++) if (x!==y && f[y]>0) {
      mass+=f[y]/4
      entries.push({x,y,end:mass})
    }
  }
  if (mass<1e-290) throw RangeError('Unresolved launch probability')
  const {uniform,normal}=randomStream(seed,145)
  let bits=0,duration=0,sqBits=0,sqDuration=0,cross=0
  const progress=[]
  for (let i=1;i<=n;i++) {
    const u=uniform()*mass
    const start=entries.find(a=>u<a.end)??entries.at(-1)
    let d=start.y-start.x,cost=bitLoss(start.x,start.y),length=1
    while (d!==0) {
      const x=Math.floor(uniform()*4)
      const y=decide(q.gain*LEVELS[x]+q.bias-2*q.tap*d+q.sigma*normal(),q.b)
      d=y-x
      cost+=bitLoss(x,y)
      length+=Number(d!==0)
      if (length>100000) throw RangeError('Runaway burst')
    }
    bits+=cost
    duration+=length
    sqBits+=cost*cost
    sqDuration+=length*length
    cross+=cost*length
    if (i===n||i%Math.ceil(n/120)===0) progress.push({cycles:i,ber:0.5*mass*bits/(i+mass*duration)})
  }
  // Delta method for the ratio of mean reward to mean cycle length.
  const r=mass*bits/(n+mass*duration)
  const ss=sqBits-2*r*cross+r*r*sqDuration-(bits-r*duration)**2/n
  const standardError=0.5*mass*Math.sqrt(Math.max(0,ss)/(n*(n-1)))/(1+mass*duration/n)
  return {mass,ber:r/2,standardError,burst:duration/n,progress}
}

// Simpler independent Gaussian tail experiment. Exponential tilting moves
// the proposal's mean to the threshold. Every contribution is reweighted.
export function tiltedTail(z,n,seed) {
  if (!(z>=0 && z<=18) || !Number.isSafeInteger(n)||n<32||n>2e6) throw RangeError('Tail experiment')
  const {normal}=randomStream(seed,244)
  let sum=0,squares=0,hits=0
  const progress=[]
  for (let i=1;i<=n;i++) {
    const noise=normal()
    hits+=Number(noise>=z)
    const weight=noise>=0?Math.exp(-z*(noise+0.5*z)):0
    sum+=weight
    squares+=weight**2
    if (i%Math.ceil(n/120)===0||i===n) progress.push({n:i,tilted:sum/i,plain:hits/i})
  }
  return {exact:qfunc(z),tilted:sum/n,plain:hits/n,
    standardError:Math.sqrt(Math.max(0,squares-sum*sum/n)/(n*(n-1))),progress}
}
