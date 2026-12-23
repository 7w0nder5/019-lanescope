import { TOUCHSTONE_UNITS, parseTouchstone } from './touchstone.mjs'
import { TAU, db, series, clamp } from './math.mjs'

export const PORT_ORDERS = Object.freeze({
  '13|24':Object.freeze([0,2,1,3]),
  '12|34':Object.freeze([0,1,2,3]),
  '14|23':Object.freeze([0,3,1,2])
})

const numberPattern=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/
function numeric(token,line) {
  if (!numberPattern.test(token)||!Number.isFinite(Number(token))) throw RangeError('Invalid number on line '+line)
  return Number(token)
}

// Full matrices, one real reference for every single-ended port. The 4-port
// Touchstone 1.x order is row major, unlike the historical two-port order.
export function parseFourPort(text) {
  if (typeof text!=='string'||text.length>24*1024**2) throw RangeError('Four-port input size')
  let scale,referenceOhm,format
  const s=[],frequenciesHz=[],values=[]
  for (const [idx,raw] of text.split(/\r\n?|\n/).entries()) {
    const line=raw.split('!')[0].trim()
    if (!line) continue
    if (line.startsWith('#')) {
      const tokens=line.slice(1).trim().toUpperCase().split(/\s+/)
      if (tokens.length!==5||scale||tokens[1]!=='S'||tokens[3]!=='R'||
          !Object.hasOwn(TOUCHSTONE_UNITS,tokens[0])||!['MA','DB','RI'].includes(tokens[2]))
        throw RangeError('Requires one # <unit> S <format> R <ohms> header')
      scale=TOUCHSTONE_UNITS[tokens[0]]
      format=tokens[2]
      referenceOhm=numeric(tokens[4],idx+1)
      if (!(referenceOhm>0)) throw RangeError('Reference impedance')
      continue
    }
    if (!scale) throw RangeError('Missing Touchstone 1.x header')
    for (const token of line.split(/\s+/)) {
      values.push(numeric(token,idx+1))
      if (values.length!==33) continue
      const f=values[0]*scale
      if (!Number.isFinite(f)||f<0||f<=(frequenciesHz.at(-1)??-1)) throw RangeError('Frequency grid')
      if (s.length>=65536) throw RangeError('Four-port point limit')
      const matrix=[]
      for (let i=1;i<=31;i+=2) {
        const a=values[i],b=values[i+1]
        if (format==='RI') matrix.push([a,b])
        else {
          const amp=format==='DB'?10**(a/20):a
          if (!(amp>=0 && Number.isFinite(amp))) throw RangeError('Invalid magnitude')
          matrix.push([amp*Math.cos(b*Math.PI/180),amp*Math.sin(b*Math.PI/180)])
        }
      }
      s.push(matrix)
      frequenciesHz.push(f)
      values.length=0
    }
  }
  if (values.length||s.length<2) throw RangeError('Incomplete four-port sweep')
  return {ports:4,parameter:'S',referenceOhm,frequenciesHz,s}
}

// Orthogonal power-wave basis M. Differential and common-mode references
// are respectively 2 Z0 and Z0/2. Return M S M^T in [d1,d2,c1,c2] order.
export function mixedMatrix(single,order) {
  const map=Object.hasOwn(PORT_ORDERS,order)&&PORT_ORDERS[order]
  if (!map||single.length!==16) throw RangeError('Explicit pair order required')
  const out=[]
  for (let i=0;i<4;i++) {
    const a=4*map[2*(i&1)],b=4*map[2*(i&1)+1],r=i<2?-1:1
    for (let j=0;j<4;j++) {
      const c=map[2*(j&1)],d=map[2*(j&1)+1],t=j<2?-1:1
      const ac=single[a+c],bc=single[b+c],ad=single[a+d],bd=single[b+d]
      out.push([(ac[0]+r*bc[0]+t*(ad[0]+r*bd[0]))/2,
                (ac[1]+r*bc[1]+t*(ad[1]+r*bd[1]))/2])
    }
  }
  return out
}

export function differential(source,order) {
  if (source.ports!==4) throw RangeError('Four ports required')
  const s=[],scd21=[],sdc21=[],scc21=[]
  for (const row of source.s) {
    const mixed=mixedMatrix(row,order)
    s.push([mixed[0],mixed[4],mixed[1],mixed[5]])
    scd21.push(mixed[12])
    sdc21.push(mixed[6])
    scc21.push(mixed[14])
  }
  const sweep={ports:2,parameter:'S',referenceOhm:source.referenceOhm*2,frequenciesHz:source.frequenciesHz,s}
  return {sweep,scd21,sdc21,scc21,order}
}

export function readNetwork(text,ports,order) {
  if (ports===4) return differential(parseFourPort(text),order)
  if (ports!==2) throw RangeError('Select two or four ports')
  const sweep=parseTouchstone(text)
  if (sweep.s.length<2||sweep.s.length>65536) throw RangeError('Two-port sweep length')
  return {sweep}
}

export const dbPair = pair=>db(Math.hypot(...pair))

export function unwrap(values) {
  let offset=0,prev=0
  return series(values.length,i=>{
    const x=Math.atan2(values[i][1],values[i][0])
    if (i) offset-=TAU*Math.round((x-prev)/TAU)
    prev=x
    return x+offset
  })
}

// Largest singular value of a complex 2x2 matrix in [11,21,12,22] order.
export function powerGain(row) {
  const [[a,b],[c,d],[e,f],[g,h]]=row
  const left=a*a+b*b+c*c+d*d,right=e*e+f*f+g*g+h*h
  const innerRe=a*e+b*f+c*g+d*h,innerIm=a*f-b*e+c*h-d*g
  return Math.sqrt((left+right+Math.hypot(left-right,2*innerRe,2*innerIm))/2)
}

export function diagnostics(sweep) {
  const {frequenciesHz:f,s}=sweep,n=f.length
  const through=s.map(row=>row[1])
  const phase=unwrap(through)
  const groupDelay=series(n,i=>{
    const l=Math.max(0,i-1),r=Math.min(n-1,i+1)
    return (phase[l]-phase[r])/(TAU*(f[r]-f[l]))
  })
  const reciprocity=series(n,i=>Math.hypot(s[i][1][0]-s[i][2][0],s[i][1][1]-s[i][2][1]))
  const singular=series(n,i=>powerGain(s[i]))
  const tx=series(n,i=>dbPair(s[i][1])),rx=series(n,i=>dbPair(s[i][0]))
  return {phase,groupDelay,reciprocity,singular,tx,rx}
}

export function bracket(frequencies,hz) {
  if (!(hz>=frequencies[0] && hz<=frequencies.at(-1))) throw RangeError('Outside measured band')
  let l=0,r=frequencies.length-1
  while (r>l+1) {
    const m=(l+r)>>1
    if (hz>=frequencies[m]) l=m
    else r=m
  }
  return [l,(hz-frequencies[l])/(frequencies[r]-frequencies[l])]
}

export function inBand(sweep,hz) {
  const [l,t]=bracket(sweep.frequenciesHz,hz)
  return sweep.s[l].map((pair,i)=>pair.map((x,k)=>x*(1-t)+t*sweep.s[l+1][i][k]))
}

// Fit a linear phase to the low band. Removing bulk delay before complex
// interpolation avoids attenuating long measured cables between bins.
export function transmission(sweep,rateHz) {
  const {frequenciesHz:f,s}=sweep
  const fmax=f.at(-1)
  if (!(rateHz>0) || rateHz/2>fmax || f[0]>0.03*rateHz || f.length<12)
    throw RangeError('Insufficient bandwidth or missing low frequencies')
  const phase=unwrap(s.map(row=>row[1]))
  const edge=Math.min(fmax*0.6,rateHz/2)
  let n=0,sx=0,sy=0,sxy=0,sxx=0,largestStep=0
  for (let i=0;i<f.length && f[i]<=edge;i++) {
    const x=f[i]/edge,y=phase[i]
    if (i) largestStep=Math.max(largestStep,Math.abs(phase[i]-phase[i-1]))
    n++
    sx+=x
    sy+=y
    sxy+=x*y
    sxx+=x*x
  }
  if (n<5 || largestStep>0.99*Math.PI) throw RangeError('Phase sampling too sparse')
  const delay=-(n*sxy-sx*sy)/(n*sxx-sx*sx)/(TAU*edge)
  const residual=s.map((row,i)=>{
    const [a,b]=row[1]
    const w=TAU*f[i]*delay
    return [a*Math.cos(w)-b*Math.sin(w),a*Math.sin(w)+b*Math.cos(w)]
  })
  function untapered(hz) {
    if (!(hz>=0)) throw RangeError('Frequency')
    if (hz<f[0]) return [residual[0][0],residual[0][1]*hz/f[0]]
    const [l,t]=bracket(f,hz)
    return residual[l].map((a,k)=>a*(1-t)+residual[l+1][k]*t)
  }
  function at(hz) {
    if (hz>=fmax) return [0,0]
    const taper=0.5-0.5*Math.cos(Math.PI*clamp((1-hz/fmax)*10,0,1))
    return untapered(hz).map(v=>taper*v)
  }
  return {delay,at,untapered,fmax,lowest:f[0],largestStep}
}
