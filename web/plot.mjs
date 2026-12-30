import { clamp,range } from '../src/math.mjs'
import { fmt,probability } from './charts.mjs'

export const COLORS=['#ffca6c','#83c8f6','#ffa390','#a0e4c0','#f2a7cd','#c0b7ff','#efec9c','#7ccfd5']
const ink='#161c22'
const mono='Consolas, "SFMono-Regular", "Liberation Mono", monospace'
const sans='"Segoe UI", "Noto Sans SC", "Microsoft YaHei", sans-serif'
const finite=Number.isFinite
const rgba=(rgb,a)=>rgb+Math.round(255*a).toString(16).padStart(2,'0')
const at=(p,u)=>p[0]+u*(p[1]-p[0])
const normal=(p,u)=>p[1]===p[0]?0.5:(u-p[0])/(p[1]-p[0])
const label=v=>Math.abs(v)<1e-12?'0':fmt(v,4)
const density=[[22,28,34],[65,51,45],[126,73,40],[185,95,45],[224,131,55],[243,166,71],[255,196,103],[255,225,151],[255,250,216]]
const surface=[[22,28,34],[32,61,86],[37,99,130],[79,145,155],[145,181,150],[218,195,117],[244,153,77],[252,103,71]]
function palette(colors,v) {
  const z=clamp(v,0,1)*(colors.length-1),a=Math.min(colors.length-2,Math.floor(z)),w=z-a
  return colors[a].map((k,i)=>Math.round(k+(colors[a+1][i]-k)*w))
}
function bounds(values,forceZero=false) {
  let lo=forceZero?0:Infinity,hi=forceZero?0:-Infinity
  for (const data of values) for (const x of data) if (finite(x)) {
    lo=Math.min(lo,x)
    hi=Math.max(hi,x)
  }
  if (lo>hi) return [-1,1]
  if (hi===lo) {
    const d=Math.abs(lo)*0.1||1
    return [lo-d,hi+d]
  }
  return [lo,hi]
}
function ticks(a,b,count) {
  const raw=(b-a)/count
  const factor=10**Math.floor(Math.log10(raw))
  const step=([1,2,2.5,5,10].find(x=>x*factor>=raw*0.9999)??10)*factor
  const first=Math.ceil(a/step-1e-7)*step
  return Array.from({length:Math.min(60,Math.max(0,Math.floor((b-first)/step+1e-7)+1))},(_,i)=>first+i*step)
}
function geometry(plot,width,height) {
  const grid=plot.type==='grid'
  const compact=width<530
  const bars=plot.lines?.some(l=>l.bars)
  const floor=plot.floor??1e-12
  const transform=plot.logY?v=>Math.log10(Math.max(floor,v)):v=>v
  const restore=plot.logY?v=>10**v:v=>v
  let xb=plot.xRange??bounds(grid?[plot.x]:plot.lines.map(s=>s.x))
  let yb=plot.yRange??bounds(grid?[plot.y]:plot.lines.map(s=>s.y),bars&&!plot.logY)
  if (bars&&!plot.xRange) xb=[xb[0]-0.56,xb[1]+0.56]
  if (plot.logY) yb=[Math.floor(transform(Math.max(floor,yb[0]))),Math.ceil(transform(yb[1]))]
  if (yb[0]===yb[1]) yb=[yb[0]-1,yb[1]+1]
  if (!grid&&!plot.yRange&&!plot.logY) {
    const margin=(yb[1]-yb[0])*0.09
    yb=[bars&&yb[0]===0?0:yb[0]-margin,yb[1]+margin]
  }
  let l=compact?47:65,r=width-(compact?20:30),top=compact?35:42,bottom=height-(compact?50:56)
  if (plot.smith) {
    const size=Math.min(r-l,bottom-top)
    l=(l+r-size)/2
    r=l+size
    top=(bottom+top-size)/2
    bottom=top+size
  }
  const x=v=>l+normal(xb,v)*(r-l)
  const y=v=>bottom-normal(yb,transform(v))*(bottom-top)
  const invertX=px=>at(xb,(px-l)/(r-l))
  const invertY=py=>restore(at(yb,(bottom-py)/(bottom-top)))
  return {l,r,top,bottom,x,y,xb,yb,invertX,invertY,restore,compact,width,height}
}

function stroke(g,x1,y1,x2,y2,color,width=1,dash=[]) {
  g.beginPath()
  g.setLineDash(dash)
  g.strokeStyle=color
  g.lineWidth=width
  g.moveTo(x1,y1)
  g.lineTo(x2,y2)
  g.stroke()
  g.setLineDash([])
}

function matrix(g,plot,geo,rawBins) {
  const {l,r,top,bottom,x,y}=geo
  const {z,paint}=plot
  const nx=plot.x.length,ny=plot.y.length
  const heat=document.createElement('canvas')
  heat.width=nx
  heat.height=ny
  const c=heat.getContext('2d')
  const pic=c.createImageData(nx,ny)
  const isEye=paint==='density'
  const [lo,hi]=plot.domain??bounds(z,true)
  // Keep the histogram untouched. Filtering affects only rendered density,
  // never the cursor, percentiles, exported samples or mask counts.
  const smooth=isEye&&!rawBins
  const coef=[0.06136,0.24477,0.38774,0.24477,0.06136]
  const matrix=smooth?z.map(column=>{
    const filtered=new Float64Array(ny)
    for(let j=0;j<ny;j++)for(let q=-2;q<=2;q++)filtered[j]+=coef[q+2]*(column[j+q]??0)
    return filtered
  }):z
  const peak=smooth?bounds(matrix,true)[1]:hi
  geo.scale=paint==='ber'?[plot.floor,1]:[lo,peak]
  const floor=plot.floor??1e-6
  const ratio=v=>paint==='ber' ? 1-Math.log10(Math.max(floor,v))/Math.log10(floor)
    :isEye?(Math.max(0,v)/Math.max(1,peak))**0.72:normal([lo,hi],v)
  const levels=Array.from({length:512},(_,i)=>palette(isEye?density:surface,i/511))
  for (let i=0;i<nx;i++) for (let j=0;j<ny;j++) {
    const v=matrix[i][j]
    const idx=4*((ny-j-1)*nx+i)
    const shade=levels[Math.round(511*clamp(ratio(v),0,1))]
    if (shade) {
      pic.data[idx]=shade[0]
      pic.data[idx+1]=shade[1]
      pic.data[idx+2]=shade[2]
      pic.data[idx+3]=255
    }
  }
  c.putImageData(pic,0,0)
  g.imageSmoothingEnabled=!plot.discrete&&!(isEye&&rawBins)
  g.imageSmoothingQuality='low'
  const xa=x(plot.x[0]),xb=x(plot.x.at(-1)),ya=y(plot.y[0]),yb=y(plot.y.at(-1))
  const dx=(xb-xa)/Math.max(1,nx-1),dy=(ya-yb)/Math.max(1,ny-1)
  g.drawImage(heat,xa-dx/2,yb-dy/2,xb-xa+dx,ya-yb+dy)
  if (plot.wires&&!rawBins) {
    g.strokeStyle='#fff5d520'
    g.lineWidth=0.7
    for (const values of plot.wires) {
      g.beginPath()
      for (let i=0;i<values.length;i++) {
        const px=x(plot.locations[i]),py=y(values[i])
        if (!i || Math.abs(plot.locations[i])===0.5) g.moveTo(px,py)
        else g.lineTo(px,py)
      }
      g.stroke()
    }
  }
}

function diamond(g,{x,y},plot) {
  const {mask,bias}=plot
  if (!mask) return
  for (let a=-1;a<=1;a++) for (let k=-2;k<=2;k+=2) {
    g.beginPath()
    g.moveTo(x(a-mask.w),y(k+bias))
    g.lineTo(x(a),y(k+bias+mask.h))
    g.lineTo(x(a+mask.w),y(k+bias))
    g.lineTo(x(a),y(k+bias-mask.h))
    g.closePath()
    g.lineWidth=1.5
    g.fillStyle='#ff776944'
    g.fill()
    g.strokeStyle='#ff9477'
    g.stroke()
  }
}

function smithGrid(g,geo) {
  const {x,y,l,r}=geo
  const circle=(u,v,radius,color)=>{
    g.beginPath()
    g.arc(x(u),y(v),radius*(r-l)/2,0,Math.PI*2)
    g.strokeStyle=color
    g.stroke()
  }
  g.save()
  circle(0,0,1,'#81a2ae')
  g.clip()
  for (const z of [0.2,0.5,1,2,5]) {
    const color=z===1?'#61818c':'#304955'
    circle(z/(1+z),0,1/(1+z),color)
    circle(1,1/z,1/z,color)
    circle(1,-1/z,1/z,color)
  }
  g.restore()
}

function axes(g,plot,geo) {
  const {l,r,top,bottom,xb,yb,x,y,compact,width,height,restore}=geo
  const stepX=compact?4:Math.max(6,Math.floor((r-l)/87))
  const xs=plot.ticks ? Array.from(range(plot.ticks.length)) : plot.eye?Array.from(range(9,-1,0.25)):ticks(...xb,stepX)
  const ys=plot.logY?Array.from(range(yb[1]-yb[0]+1,yb[0])):plot.eye?Array.from(range(9,-4)):ticks(...yb,7)
  g.font=(compact?11:13)+'px '+mono
  g.textAlign='center'
  g.fillStyle='#c2c9d0'
  const stride=Math.max(1,Math.ceil(xs.length*(plot.ticks?64:44)/(r-l)))
  xs.forEach((v,j)=>{
    const px=x(v)
    const zero=v===0
    stroke(g,px,top,px,bottom,zero?'#bed2db61':'#b1ccdc24',zero?1.2:0.9,zero&&plot.eye?[3,5]:[])
    if (j%stride===0||zero&&plot.eye) {
      const value=plot.ticks?.[j]??label(v)
      const max=Math.min(plot.ticks?80:55,(r-l)*stride/xs.length-2)
      const half=Math.min(max,g.measureText(value).width)*0.5
      g.fillText(value,clamp(px,half+4,width-half-4),bottom+19,max)
    }
  })
  g.textAlign='right'
  ys.forEach(v=>{
    const py=y(restore(v))
    if (py<top-1 || py>bottom+1) return
    stroke(g,l,py,r,py,v===0?'#c6dded51':'#c0dbf22a')
    g.fillText(plot.logY?'1e'+v:label(v),l-9,py+4,l-12)
  })
  g.strokeStyle='#8abdd33b'
  g.strokeRect(l,top,r-l,bottom-top)
  g.fillStyle='#e1e5e9'
  g.font=(compact?11:13)+'px '+sans
  g.textAlign='left'
  g.fillText(plot.yLabel,compact?16:l,compact?20:25,plot.type==='grid'?(r-l)*0.5:r-l)
  g.textAlign='center'
  g.fillText(plot.xLabel,(l+r)/2,height-10,width-20)
  if (plot.type==='grid') {
    const w=compact?41:100
    const right=r-(compact?40:54),yy=compact?17:21
    const grad=g.createLinearGradient(right-w,0,right,0)
    const palette=plot.eye?density:surface
    palette.forEach((a,i)=>grad.addColorStop(i/(palette.length-1),'rgb('+a.join(',')+')'))
    g.fillStyle=grad
    g.fillRect(right-w,yy-4,w,7)
    g.fillStyle='#e1e5e9'
    g.font=(compact?11:12)+'px '+mono
    const [low,high]=geo.scale
    const endpoint=x=>plot.paint==='ber'?probability(x):fmt(x,2)
    g.textAlign='right'
    g.fillText(endpoint(low),right-w-6,yy+4,compact?39:53)
    g.textAlign='left'
    g.fillText(endpoint(high),right+6,yy+4,compact?39:53)
  }
}

function traces(g,plot,geo) {
  const {x,y,l,r,bottom,top}=geo
  const bars=plot.lines.filter(s=>s.bars)
  const barWidth=bars.length?(r-l)/(plot.ticks?.length??bars[0].x.length)*0.67/bars.length:0
  let barIndex=0
  for (const [i,s] of plot.lines.entries()) {
    const color=COLORS[(s.color??i)%COLORS.length]
    if (s.bars) {
      g.fillStyle=color
      const offset=(barIndex++-bars.length/2)*barWidth
      for (let j=0;j<s.x.length;j++) {
        if (!finite(s.y[j])) continue
        const yy=y(s.y[j]),base=plot.logY?bottom:y(0)
        g.fillRect(x(s.x[j])+offset,Math.min(yy,base),Math.max(1,barWidth-1),Math.abs(base-yy))
        // A small nonzero difference can be less than one device pixel.
        // Annotate it without changing the scale or inflating a bar.
        if (plot.valueLabels&&bars.length===1) {
          const large=Math.abs(base-yy)>28
          const sign=yy>base?1:-1
          const center=large?yy-sign*13:base+(base<top+22?14:-14)
          g.save()
          g.font='bold '+(geo.compact?10:12)+'px '+mono
          g.textAlign='center'
          g.textBaseline='middle'
          g.fillStyle=large?ink:'#e3f5fc'
          g.fillText(plot.valueLabels[j],x(s.x[j]),clamp(center,top+9,bottom-9),large?barWidth-3:(r-l)/s.x.length-3)
          g.restore()
        }
      }
      continue
    }
    g.beginPath()
    g.strokeStyle=s.thin?rgba(color,0.14):color
    g.lineWidth=s.thin?1:1.8
    g.lineJoin='round'
    g.setLineDash(s.dash?[5,5]:[])
    let down=false,last=0
    for (let j=0;j<s.x.length;j++) {
      const v=s.y[j]
      if (!finite(v)||!finite(s.x[j])) {down=false;continue}
      const px=x(s.x[j]),py=y(v)
      if (down) {
        if (s.step) g.lineTo(px,last)
        g.lineTo(px,py)
      } else g.moveTo(px,py)
      last=py
      down=true
    }
    g.stroke()
    g.setLineDash([])
    if (s.points||s.x.length<16) {
      g.fillStyle=color
      for (let j=0;j<s.x.length;j++) if (finite(s.y[j])) {
        g.beginPath()
        g.arc(x(s.x[j]),y(s.y[j]),2.8,0,2*Math.PI)
        g.fill()
      }
    }
  }
  if (finite(plot.marker)) stroke(g,x(plot.marker),top,x(plot.marker),bottom,'#fff5a1',1.5,[2,4])
}

export function renderPlot(canvas,plot,rawBins=false) {
  const width=Math.round(canvas.clientWidth),height=Math.round(canvas.clientHeight)
  if (!width||!height) return null
  const scale=Math.min(3,Math.max(1,window.devicePixelRatio))
  canvas.width=Math.round(width*scale)
  canvas.height=Math.round(height*scale)
  const g=canvas.getContext('2d')
  g.scale(scale,scale)
  const geo=geometry(plot,width,height)
  const {l,r,top,bottom,x,y}=geo
  g.fillStyle=ink
  g.fillRect(0,0,width,height)
  function clip() {
    g.save()
    g.beginPath()
    g.rect(l,top,r-l,bottom-top)
    g.clip()
  }
  clip()
  if (plot.type==='grid') matrix(g,plot,geo,rawBins)
  g.restore()
  axes(g,plot,geo)
  clip()
  if (plot.smith) smithGrid(g,geo)
  if (plot.type==='line') traces(g,plot,geo)
  if (plot.eye) {
    for (let k=-2;k<=2;k+=2) stroke(g,l,y(k+plot.bias),r,y(k+plot.bias),'#d9e1e9ae',1,[5,5])
    // At 0 UI, show only positive percentile gaps. A closed eye has no span.
    for (const row of plot.openings??[]) {
      if (!row||row.gap<=0) continue
      const a=y(row.center-row.gap/2),b=y(row.center+row.gap/2),mid=x(0)
      const ink='#8ed8ff'
      stroke(g,mid,a,mid,b,ink,1.6)
      for(const edge of [a,b])stroke(g,mid-5,edge,mid+5,edge,ink,2)
    }
    diamond(g,geo,plot)
  }
  g.restore()
  return geo
}

function nearest(a,value) {
  let best=0
  for (let i=1;i<a.length;i++) if (Math.abs(a[i]-value)<Math.abs(a[best]-value)) best=i
  return best
}

export function probePlot(plot,geo,px,py) {
  const {invertX,invertY,l,r,top,bottom}=geo
  const x=invertX(clamp(px,l,r)),y=invertY(clamp(py,top,bottom))
  if (plot.type==='grid') {
    const i=nearest(plot.x,x),j=nearest(plot.y,y),value=plot.z[i][j]
    return [fmt(plot.x[i],4)+' / '+fmt(plot.y[j],4),plot.paint==='ber'?'BER  '+probability(value):fmt(value,5)]
  }
  const current=plot.lines[0]
  let k=nearest(current.x,x)
  if (plot.smith) {
    let dist=Infinity
    for (let i=0;i<current.x.length;i++) {
      const d=Math.hypot(current.x[i]-x,current.y[i]-y)
      if (d<dist) {dist=d;k=i}
    }
  }
  const result=[plot.ticks?.[k]??fmt(current.x[k],5)]
  for (const s of plot.lines.slice(0,plot.overlay?1:6))
    result.push(s.label+'  '+fmt(s.y[plot.smith?k:nearest(s.x,x)],5))
  return result
}
