// Plain structured-clone data lets the same render definitions drive a
// Web Worker, a command-line report and deterministic browser tests.
export function fmt(x,places=3) {
  if (!Number.isFinite(x)) return '—'
  if (x===0) return '0'
  if (Math.abs(x)>=1e6||Math.abs(x)<10**(-places)) return x.toExponential(2)
  return Number(x.toFixed(places)).toString()
}
export const probability=x=>x===0?'0':!Number.isFinite(x)?'—':x>=0.01?fmt(x,4):x.toExponential(2)
export const percent=(x,d=2)=>Number.isFinite(x)?fmt(x*100,d)+'%':'—'
export const integer=x=>Number.isFinite(x)?x.toLocaleString('en-US'):'—'
export const metric=(name,value,unit='',tone='')=>({name,value:String(value),unit,tone})
export const table=(header,rows)=>({header,rows})
export const curve=(label,x,y,opts={})=>({label,x,y,...opts})
export const line=(title,xLabel,yLabel,lines,opts={})=>({type:'line',title,xLabel,yLabel,lines,...opts})
export const grid=(title,xLabel,yLabel,x,y,z,opts={})=>({type:'grid',title,xLabel,yLabel,x,y,z,...opts})
export const field=(key,label,value,min,max,step,unit='')=>({key,label,value,min,max,step,unit})
export const select=(key,label,value,choices)=>({key,label,value,choices})
export const screen=(metrics,plots,detail,note,options=[],extra={})=>({metrics,plots,detail,note,options,...extra})

export function sampleRows(n,span,center=0) {
  const first=Math.max(0,Math.min(n-span,center-Math.floor(span/3)))
  return Array.from({length:Math.min(n,span)},(_,i)=>first+i)
}

export function barPlot(title,xLabel,yLabel,labels,groups,opts={}) {
  const x=labels.map((_,i)=>i)
  return line(title,xLabel,yLabel,groups.map(([label,values],k)=>curve(label,x,values,{bars:true,color:k})),{ticks:labels,...opts})
}
