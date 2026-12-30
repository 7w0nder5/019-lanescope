import { fmt,probability,percent,integer,metric,table,curve,line,grid,field,screen,barPlot,sampleRows } from './charts.mjs'
import { eyeDiagram,eyeTraces,maskHits,levelsOf,voltageSweep } from '../src/eye.mjs'
import { receiveSequence } from '../src/sequence.mjs'
import { range } from '../src/math.mjs'
import { hardwareReplay } from '../src/equalizer.mjs'

const keys=['adc','linear','dfe']
const stages=['ADC','FFE','FFE + DFE']
const stageName=k=>stages[keys.indexOf(k)]
const plotOrder=['dfe','adc','linear']

function eyePlot(eye,key,t,bias,mask=null) {
  const d=eye[key]
  const x=range(2*eye.phases.length-1,-1,1/(eye.phases.length-1))
  // Repeat the folded UI about the eye center. Endpoints are separate
  // secondary-sampler histories, so show a single value on the seam.
  const z=Array.from(x,(_,i)=>d.density[(i+(eye.phases.length>>1))%(eye.phases.length-1)])
  return grid(stageName(key),t('相位 · UI','Phase · UI'),t('归一化电平','Level'),x,d.v,z,
    {paint:'density',eye:true,mask,bias,yRange:[-4.65,4.65],xRange:[-1,1]})
}

function receiverRows(ctx) {
  const {link:{config:c,data,clock,rx},memo,t}=ctx
  const {ml,soft}=memo('sequence',()=>receiveSequence(c,data,clock))
  const {fixed}=memo('hardware',()=>hardwareReplay(c,data,clock))
  return [['ADC',rx.adc],['FFE',rx.linear],['FFE + DFE',rx.dfe],['Viterbi',ml],['BCJR',soft],
    ['Q8 · RTL',fixed],[t('正确历史','Oracle'),rx.genie]]
}

export function eyes(ctx) {
  const {id,t,options:o,link:{config:c,data,rx,clock},memo}=ctx
  const bits=c.count*2
  const m=metric,p=probability
  const measured=t('载荷比特','Payload bits')
  const level=t('归一化电平','Level')
  const phase=t('采样偏移 · UI','Offset · UI')
  const errorLabel=t('错误位','Bit errors')
  const stage=t('接收路径','Receiver')
  const observed=t('图中只统计这一帧。某个采样点没有观测到错误，仍需根据载荷长度估计 BER 上界。','Counts cover this payload. Even at a point with zero observed errors, the BER upper bound depends on the payload length.')
  if (id==='compare') {
    const rows=receiverRows(ctx)
    const physical=rows.slice(0,-1)
    const best=physical.reduce((a,b)=>a[1].bitErrors<=b[1].bitErrors?a:b)
    const detail=table([stage,errorLabel,'BER','SER',t('最长突发','Longest run')],rows.map(([k,r])=>[k,r.bitErrors,p(r.ber),p(r.ser),r.longest]))
    const bars=(name,extract)=>barPlot(name,stage,name,['ADC','FFE','DFE','ML','MAP','Q8','REF'],[[name,rows.map(([,r])=>extract(r))]])
    return screen([m(t('最低误码','Lowest BER'),best[0]),m(errorLabel,best[1].bitErrors,t('位','bits')),m('BER',p(best[1].ber)),m(measured,integer(bits))],
      [bars(errorLabel,r=>r.bitErrors),bars('SER',r=>r.ser),bars(t('最长突发','Longest run'),r=>r.longest)],detail,
      t('ML 与 MAP 保留前两个符号的记忆。Q8 固定用四个前馈和两个反馈抽头。图中的 REF 对应表中的「正确历史」，不参与最低误码率的排名。','ML and MAP use two symbols of memory. Q8 uses four feedforward and two feedback taps. REF is the Oracle row in the table and is excluded from the lowest BER ranking.'))
  }
  if (id==='trace') {
    const center=o.symbol??(rx.dfe.bursts[0]?.start??48)
    const indices=sampleRows(c.count,48,center)
    const graph=(label,lines)=>line(label,t('载荷符号序号','Payload index'),level,lines,{marker:center})
    const col=(label,values,opts)=>curve(label,indices,indices.map(i=>values[i]),opts)
    const truth=col('TX',rx.expected,{step:true})
    const j=data.payloadStart+center
    return screen([m(t('符号序号','Symbol'),center),m('TX',rx.expected[center]),m('ADC',fmt(clock.values[j])),m('DFE',fmt(rx.dfe.out[center]))],
      [graph(t('判决追踪','Decisions'),[truth,col('DFE',rx.dfe.out,{points:true}),col(t('判决','Decision'),rx.dfe.decisions,{step:true})]),
       graph(t('采样对比','Samples'),[truth,col('ADC',rx.adc.out,{points:true})])],
      table(['UI','TX','ADC','FFE','DFE',t('判决','Sliced'),errorLabel],sampleRows(c.count,12,center).map(i=>
        [i,rx.expected[i],fmt(rx.adc.out[i]),fmt(rx.linear.out[i]),fmt(rx.dfe.out[i]),rx.dfe.decisions[i],rx.dfe.bits[2*i]+rx.dfe.bits[2*i+1]])),
      t('载荷从 0 开始计数。训练标签只在载荷开始前用于初始化。','The payload starts at index 0. Training labels initialize the feedback history only.'),
      [field('symbol',t('符号','Symbol'),center,0,c.count-1,1)])
  }
  const eye=memo('eye',()=>eyeDiagram(ctx.link,c.count>8192?33:65))
  const d=eye.dfe
  const detail=table([stage,errorLabel,'BER','EVM',t('最小眼高','Min gap'),t('眼宽','Width')],keys.map(k=>
    [stageName(k),rx[k].bitErrors,p(rx[k].ber),percent(rx[k].evm),fmt(eye[k].center.levels.worst),fmt(eye[k].width)+' UI']))
  const stageMetrics=k=>[m('BER · '+stageName(k),p(rx[k].ber),'','signal'),
    m(errorLabel,rx[k].bitErrors,'/ '+integer(bits)),
    m(t('最小眼高','Min eye height'),fmt(eye[k].center.levels.worst)),
    m(t('眼宽','Eye width'),fmt(eye[k].width),'UI')]
  const base=stageMetrics('dfe')
  const withStage=(plot,k)=>({...plot,metrics:stageMetrics(k),row:keys.indexOf(k)})
  const plots=(mask=null)=>plotOrder.map(k=>eyePlot(eye,k,t,c.slicer,mask))
  if (id==='eye') {
    const traces=memo('traces',()=>eyeTraces(ctx.link,108))
    const thin=traces.rows.map(r=>curve('DFE',traces.xs,r.dfe,{color:0,thin:true}))
    const views=plots().map((plot,i)=>{
      const k=plotOrder[i]
      // Only the center phase owns these percentile limits.
      return withStage({...plot,openings:eye[k].center.levels.eyes},k)
    })
    views[0].wires=traces.rows.map(row=>row.dfe)
    views[0].locations=traces.xs
    return screen(base,[...views,line(t('轨迹','Traces'),phase,level,thin,{yRange:[-5,5],xRange:[-1,1],overlay:true})],
      detail,t('中心相位取 0 UI。眼高为上一级电平的第 1 百分位减去下一级的第 99 百分位。负值表示两级重叠。眼宽只计中心附近三眼同时打开的连续区间。','At 0 UI, subtract the lower level’s 99th percentile from the upper level’s 1st percentile. Negative gaps mark overlap. Width spans consecutive phases around zero with all three eyes open.'))
  }
  if (id==='phase') {
    const v=memo('threshold',()=>voltageSweep(ctx.link))
    const y=k=>eye[k].ber
    const best=d.ber.indexOf(Math.min(...d.ber))
    const graph=(name,label,x,g)=>line(name,label,'BER',keys.map((k,i)=>curve(stages[i],x,g(k))),{logY:true,floor:0.5/bits})
    return screen([m(t('最低观测 BER','Minimum BER'),p(d.ber[best])),m(t('首个最低点','First minimum'),fmt(eye.phases[best]),'UI'),
      m(t('步长','Phase step'),fmt(eye.phases[1]-eye.phases[0],5),'UI'),m(measured,integer(bits))],
      [graph(t('相位','Phase'),phase,eye.phases,y),graph(t('电压','Voltage'),t('门限偏移','Slicer offset'),v.x,k=>v[k])],detail,
      t('对数坐标无法显示零值。没有观测到错误时，曲线按半个错误位除以载荷位数绘制。电压扫描只改判决门限，沿用中心相位的反馈历史。','On the log scale, zero errors plot at 0.5 divided by the payload bit count. The voltage scan shifts the slicer alone, keeping the feedback history from the center phase.'))
  }
  if (id==='contour') return screen(base,plotOrder.map(k=>
    withStage(grid(stageName(k),phase,t('门限偏移','Slicer offset'),eye.phases,eye.voltage,eye[k].map,{paint:'ber',floor:0.5/bits}),k)),detail,observed)
  if (id==='opening') {
    const v=d.v
    const histogram=keys.map((k,i)=>curve(stages[i],v,eye[k].center.hist.bins))
    const gap=keys.map((k,i)=>curve(stages[i],eye.phases,eye[k].gap))
    const stats=levelsOf(rx.dfe.out,rx.expected)
    return screen([m(t('电平间距均匀度','Spacing ratio'),percent(stats.uniformity)),...stats.eyes.map((r,i)=>m(t('眼高 ','Height ')+(i+1),fmt(r?.gap)))],
      [line(t('条件开度','Opening'),phase,t('最小眼高','Min gap'),gap),line(t('分布','Histogram'),level,t('计数','Samples'),histogram)],
      table(['TX',t('计数','Samples'),t('均值','Mean'),'σ','P01','P99'],stats.levels.map((r,i)=>[2*i-3,r?.n??0,fmt(r?.mean),fmt(r?.std),fmt(r?.low),fmt(r?.high)])),
      t('缺少某个发送电平时，相关眼高留空。间距均匀度为最小相邻间距除以平均间距。','Gaps are unavailable for absent levels. Spacing ratio is minimum adjacent spacing divided by mean spacing.'))
  }
  if (id==='mask') {
    const w=o.halfWidth??0.09,h=o.halfHeight??0.2
    const hits=keys.map(k=>maskHits(eye,k,w,h,c.slicer))
    const n=eye.phases.length*c.count
    const readout=i=>[m(t('落罩点','Hits')+' · '+stages[i],integer(hits[i].total)),
      m(t('落罩比例','Hit rate'),percent(hits[i].total/n,4)),
      m(t('采样数','Samples'),integer(n)),m(t('相位数','Phases'),eye.phases.length)]
    const panels=plots({w,h}).map((plot,i)=>{
      const row=keys.indexOf(plotOrder[i])
      return {...plot,metrics:readout(row),row}
    })
    return screen(panels[0].metrics,panels,
      table([stage,t('下眼','Lower'),t('中眼','Middle'),t('上眼','Upper'),t('合计','Total')],hits.map((r,i)=>[stages[i],...r.counts,r.total])),
      t('按电平直方图的箱中心判定。同一符号在多个相位可重复计数，眼罩用于教学。','Bin centers determine hits. A symbol can contribute at multiple phases. These are illustrative masks.'),
      [field('halfWidth',t('半宽','Half width'),w,0.01,0.48,0.01,'UI'),field('halfHeight',t('半高','Half height'),h,0.05,0.9,0.05)])
  }
  throw RangeError('Eye instrument')
}
