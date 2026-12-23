import { fmt,integer,metric,table,screen,barPlot,select } from './charts.mjs'

export function precision(t,record,options={}) {
  const split=options.precisionSplit??'holdout'
  if (!['holdout','selection','all'].includes(split)) throw RangeError('Precision split')
  const group=record[split]
  const {rows}=group
  const chosen=rows.find(r=>r.fraction===record.selected)
  const labels=rows.map(r=>String(r.fraction))
  const axis=t('系数小数位','Coefficient fraction bits')
  const bars=(name,unit,f)=>barPlot(name,axis,unit,labels,[[unit,rows.map(f)]])
  const subset=rows.filter(r=>r.fraction<=13)
  return screen([metric(t('每种配置帧数','Frames per format'),integer(group.frames)),
    metric(t('六种配置总周期','Cycles across formats'),fmt(6*group.cycles/1e9,4),'×10⁹'),
    metric(t('选型集选出','Selected fraction'),record.selected,'bit'),
    metric(t('相对 14 位','Against 14 bits'),fmt(chosen.delta,7),'Δ BER')],
    [bars(t('误码率','Bit error rate'),'BER',r=>r.ber),
      bars(t('系数限幅','Tap clipping'),t('受影响帧 / %','Frames affected / %'),r=>100*r.limitedFrames/group.frames),
      barPlot(t('细看 8–13 位','Zoom 8–13'),axis,t('相对选型的错误位差','Bit errors minus selected'),
        subset.map(r=>String(r.fraction)),[['Δ bit',subset.map(r=>r.errors-chosen.errors)]]),
      bars(t('相对 14 位','Against 14 bits'),'Δ BER',r=>r.delta)],
    table([t('小数位','Frac.'),t('正量程','Max tap'),t('错误位','Errors'),t('限幅帧','Clipped frames'),
      t('输出饱和','Output clips'),'Δ BER',t('差值 95% 区间','95% interval for Δ')],
      rows.map(r=>[r.fraction,fmt(32767/2**r.fraction,5),integer(r.errors),integer(r.limitedFrames),
        integer(r.saturated),fmt(r.delta,7),'['+fmt(r.lo,7)+', '+fmt(r.hi,7)+']'])),
    t('16 位系数每多留一位小数，步长和量程同时减半。前半通道按错误位最少选型，后半独立检验。区间按通道配对，基准为 14 位小数。周期数来自 Yosys CXXRTL 仿真。',
      'Each extra fractional bit halves both step and range in a 16-bit tap. Select the fewest errors on the first half of channels and check on the second half. Intervals pair channels against 14 fractional bits. Cycles use Yosys CXXRTL.'),
    [select('precisionSplit',t('通道组','Channel set'),split,[['holdout',t('留出检验','Held out')],
      ['selection',t('选型','Selection')],['all',t('全部','All')]])])
}
