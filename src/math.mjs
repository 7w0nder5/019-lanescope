// SI at physical interfaces. Decibels here refer to voltage ratios.
export const TAU = 2 * Math.PI
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
export const db = amplitude => 20 * Math.log10(Math.max(1e-15, Math.abs(amplitude)))
export const lin = decibels => 10 ** (decibels / 20)
export const total = data => data.reduce((a,b) => a+b, 0)
export const mean = data => total(data) / data.length
export const range = (count, start=0, step=1) => Float64Array.from({length:count}, (_,i) => start+i*step)
export const series = (count, f) => Float64Array.from({length:count}, (_,i) => f(i))
export const dot = (a,b) => a.reduce((s,v,i) => s + v*b[i], 0)
export const norm = data => Math.sqrt(dot(data,data))
export const rms = data => norm(data)/Math.sqrt(data.length)

export function describe(data) {
  if (!data.length) throw RangeError('No samples')
  let lo = Infinity, hi = -Infinity, center = 0, m2 = 0, n = 0
  for (const x of data) {
    const diff = x-center
    center += diff/(++n)
    m2 += diff*(x-center)
    lo = Math.min(lo,x)
    hi = Math.max(hi,x)
  }
  if (!Number.isFinite(m2)) throw RangeError('Invalid signal')
  return {min:lo,max:hi,mean:center,std:Math.sqrt(m2/n),n}
}

export function percentile(sorted, p) {
  if (!sorted.length || !(p>=0 && p<=1)) throw RangeError('Quantile domain')
  const x = p*(sorted.length-1)
  const left = Math.floor(x), t = x-left
  return sorted[left]*(1-t) + sorted[Math.ceil(x)]*t
}

export function sample(values,x) {
  if (x<=0) return values[0]
  if (x>=values.length-1) return values[values.length-1]
  const i=Math.floor(x)
  return values[i]+(values[i+1]-values[i])*(x-i)
}

// Standard normal survival. Evaluate the smaller tail directly.
export function qfunc(z) {
  if (z<0) return 1-qfunc(-z)
  if (z>39) return 0
  const phi = Math.exp(-0.5*z*z)/Math.sqrt(TAU)
  if (z<2.4) {
    let term=z, sum=z
    for (let k=3;k<101;k+=2) {
      term *= z*z/k
      sum += term
      if (term<1e-18) break
    }
    return 0.5-phi*sum
  }
  // Laplace continued fraction for Mills' ratio.
  let den=z
  for (let k=z>6?24:80;k>=1;k--) den=z+k/den
  return phi/den
}

export function normalMass(left,right) {
  if (!(left<=right)) throw RangeError('Reversed interval')
  return left<0 ? qfunc(-right)-qfunc(-left) : qfunc(left)-qfunc(right)
}

export function inverseQ(p) {
  if (!(p>0 && p<1)) throw RangeError('Probability outside (0,1)')
  if (p>0.5) return -inverseQ(1-p)
  if (p===0.5) return 0
  let lo=0,hi=39
  for (let i=0;i<64;i++) {
    const mid=(lo+hi)/2
    if (qfunc(mid)>p) lo=mid
    else hi=mid
  }
  return (lo+hi)/2
}

export function wilson(k,n,confidence=0.95) {
  if (!Number.isSafeInteger(k)||!Number.isSafeInteger(n)||n<=0||k<0||k>n||!(confidence>0&&confidence<1))
    throw RangeError('Invalid binomial counts or confidence')
  const z=inverseQ((1-confidence)/2), p=k/n
  const mid=(k+0.5*z*z)/(n+z*z)
  const delta=z*Math.sqrt(k*(1-p)+0.25*z*z)/(n+z*z)
  return [k===0?0:mid-delta,k===n?1:mid+delta]
}

export function zeroLimit(n,confidence=0.95) {
  if (!Number.isSafeInteger(n)||n<=0||!(confidence>0&&confidence<1)) throw RangeError('Trial count or confidence')
  return -Math.expm1(Math.log1p(-confidence)/n)
}

// SplitMix64 is used to reproduce physical-model parameter draws across languages.
export function splitMix(seed) {
  let state=BigInt(seed)
  return () => {
    state=BigInt.asUintN(64,state+0x9e3779b97f4a7c15n)
    let x=state
    x=BigInt.asUintN(64,(x^(x>>30n))*0xbf58476d1ce4e5b9n)
    x=BigInt.asUintN(64,(x^(x>>27n))*0x94d049bb133111ebn)
    return Number((x^(x>>31n))>>11n)/2**53
  }
}

// Per-stream xoshiro128** with an independent SplitMix initial state.
export function randomStream(seed,stream=0) {
  const init=splitMix(BigInt(seed)+(BigInt(stream)<<32n))
  let [a,b,c,d]=Array.from({length:4},()=>init()*2**32|0)
  function uniform() {
    const x=Math.imul(b,5)
    const result=Math.imul((x<<7)|(x>>>25),9)>>>0
    const t=b<<9
    c^=a
    d^=b
    b^=c
    a^=d
    c^=t
    d=(d<<11)|(d>>>21)
    return (result+0.5)/4294967296
  }
  let spare
  function normal() {
    if (spare!==undefined) {
      const z=spare
      spare=undefined
      return z
    }
    const radius=Math.sqrt(-2*Math.log(uniform()))
    const angle=TAU*uniform()
    spare=radius*Math.sin(angle)
    return radius*Math.cos(angle)
  }
  return {uniform,normal}
}

// In-place radix-2 decimation in time. Inverse includes normalization.
export function fft(re,im,inverse=false) {
  const n=re.length
  if (!n || n!==im.length || (n&(n-1))!==0 || re===im) throw RangeError('FFT requires split buffers of equal power-of-two length')
  for (let i=1,j=0;i<n;i++) {
    let bit=n>>>1
    for (;j&bit;bit>>>=1) j^=bit
    j|=bit
    if (i<j) {
      const x=re[j],y=im[j]
      re[j]=re[i]
      im[j]=im[i]
      re[i]=x
      im[i]=y
    }
  }
  for (let span=2;span<=n;span*=2) {
    const angle=(inverse?TAU:-TAU)/span
    const cs=Math.cos(angle),sn=Math.sin(angle),half=span>>>1
    for (let base=0;base<n;base+=span) {
      let a=1,b=0
      for (let j=base;j<base+half;j++) {
        const k=j+half
        const x=a*re[k]-b*im[k], y=a*im[k]+b*re[k]
        re[k]=re[j]-x
        im[k]=im[j]-y
        re[j]+=x
        im[j]+=y
        const next=a*cs-b*sn
        b=b*cs+a*sn
        a=next
      }
    }
  }
  if (inverse) for (let i=0;i<n;i++) {
    re[i]/=n
    im[i]/=n
  }
}

export function realImpulse(positive) {
  const n=2*(positive.length-1)
  const re=new Float64Array(n),im=new Float64Array(n)
  for (let k=0;k<=n/2;k++) {
    const [a,b]=positive[k]
    re[k]=a
    if (k && k<n/2) {
      im[k]=b
      re[n-k]=a
      im[n-k]=-b
    }
  }
  fft(re,im,true)
  return re
}

export function convolve(a,b) {
  if (!a.length || !b.length) throw RangeError('Empty convolution')
  const n=a.length+b.length-1
  const size=2**Math.ceil(Math.log2(n))
  const ar=new Float64Array(size),ai=new Float64Array(size)
  const br=new Float64Array(size),bi=new Float64Array(size)
  ar.set(a)
  br.set(b)
  fft(ar,ai)
  fft(br,bi)
  for (let k=0;k<size;k++) {
    const p=ar[k]*br[k]-ai[k]*bi[k]
    ai[k]=ar[k]*bi[k]+ai[k]*br[k]
    ar[k]=p
  }
  fft(ar,ai,true)
  return ar.slice(0,n)
}

// Ridge least squares via streaming Givens QR. No X^T X or inverse.
export function regression(width,ridge=0) {
  if (!Number.isInteger(width)||width<1||width>256||!(ridge>=0&&Number.isFinite(ridge)))
    throw RangeError('Regression dimension or penalty')
  const upper=Array.from({length:width},(_,i)=>{
    const row=new Float64Array(width+1)
    row[i]=Math.sqrt(ridge)
    return row
  })
  const work=new Float64Array(width+1)
  let rss=0,rows=0
  function push(x,y) {
    if (x.length!==width) throw RangeError('Regression row length')
    rows++
    work.set(x)
    work[width]=y
    for (let i=0;i<width;i++) {
      if (work[i]===0) continue
      const row=upper[i]
      const r=Math.hypot(row[i],work[i])
      const c=row[i]/r,s=work[i]/r
      row[i]=r
      for (let j=i+1;j<=width;j++) {
        const t=c*row[j]+s*work[j]
        work[j]=c*work[j]-s*row[j]
        row[j]=t
      }
    }
    rss+=work[width]**2
  }
  function solve() {
    const weights=new Float64Array(width)
    for (let i=width-1;i>=0;i--) {
      const row=upper[i]
      if (!(row[i]>1e-12)) throw RangeError('Singular design')
      let y=row[width]
      for (let j=i+1;j<width;j++) y-=row[j]*weights[j]
      weights[i]=y/row[i]
    }
    return {weights,rss,rows}
  }
  return {push,solve}
}
