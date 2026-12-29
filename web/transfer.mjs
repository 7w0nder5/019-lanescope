import { DESIGN,END,POWERS,transferTrial } from '../src/transfer.mjs'
import { fmt,metric,table,curve,line,screen,barPlot,field } from './charts.mjs'

export function transferPage({t,options,memo},report) {
  const {policy,all,byRate}=report
  const id=options.channel??all.chosen.worst
  if(!Number.isSafeInteger(id)||id<DESIGN||id>=END)throw RangeError('Held-out channel')
  const replay=memo('transfer-'+id,()=>transferTrial(id,policy.power))
  const {row,scales,fitGmi,testGmi,trace}=replay
  const initial=row.scores[0],chosen=row.scores[policy.index]
  const full=t('直接沿用','Direct'),shrink=t('选定策略','Selected')
  const rates=byRate.map(r=>String(r.rate))
  const conditions=[all,...byRate]
  const rows=conditions.flatMap((group,i)=>[
    [full,group.direct],[shrink,group.chosen],[t('选定 − 直接','Selected − direct'),group.versusDirect]
  ].map(([name,d])=>[i?rates[i-1]:t('合计','All'),name,fmt(d.delta,7),
    '['+fmt(d.lo,7)+', '+fmt(d.hi,7)+']',fmt(d.brierDelta,7),d.better,d.ties,d.worse]))
  const note=t(
    `首帧拟合倍率 s，次帧重训后用 s^α 计分。前 ${DESIGN} 条通道选出 α = ${policy.power}。表中两种策略均与不缩放比较，第三行比较二者。区间按通道分层估计，分组仅供探索。最大下降在 ${all.chosen.worst}，最大提升在 ${all.chosen.best}。本帧错 ${trace.errors} 位，错位与正确位分别贡献 ${fmt(trace.wrongDelta,6)} 和 ${fmt(trace.rightDelta,6)} bit/UI。正倍率不改变判决。`,
    `Fit s on frame 1, retrain and score with s^α on frame 2. The first ${DESIGN} channels chose α = ${policy.power}. Table rows compare each policy with unit scale, then with each other. Stratified intervals, exploratory subgroups. Worst drop on ${all.chosen.worst}, best gain on ${all.chosen.best}. This frame has ${trace.errors} errors. Wrong and correct bits contribute ${fmt(trace.wrongDelta,6)} and ${fmt(trace.rightDelta,6)} bit/UI. Positive rescaling preserves decisions.`)
  return screen([
    metric(t('首帧倍率','First scale'),fmt(row.scale,4)),
    metric(t('应用倍率','Applied'),fmt(row.scale**policy.power,4)),
    metric(t('次帧原始 GMI','Frame 2 GMI'),fmt(initial.gmi,5),'bit/UI'),
    metric(t('次帧校准 GMI','Scaled GMI'),fmt(chosen.gmi,5),'bit/UI')],
    [line(t('逐帧复算','Two frames'),t('倍率','Scale'),'bit/UI',[
       curve(t('首帧','Fit'),scales,fitGmi),curve(t('次帧','Test'),scales,testGmi)],{marker:row.scale**policy.power}),
     line(t('贡献累积','Cumulative gain'),t('次帧符号序号','Test symbol'),'Δ GMI / bit/UI',[
       curve('Δ GMI',trace.cumulative.map((_,i)=>i),trace.cumulative)],{marker:trace.bit===null?null:trace.bit>>1}),
     barPlot(t('留出集','Held out'),'GBd','Δ GMI / bit/UI',rates,
       [[full,byRate.map(r=>r.direct.delta)],[shrink,byRate.map(r=>r.chosen.delta)]]),
     line(t('选型集','Design set'),'α','GMI / bit/UI',[curve('GMI',POWERS,policy.gmi,{points:true})],{marker:policy.power})],
    table(['GBd',t('策略','Policy'),'Δ GMI',t('Δ GMI 95% 区间','95% interval for Δ GMI'),'Δ Brier',
      t('GMI 升','Better'),t('平','Tied'),t('降','Worse')],rows),note,
    [field('channel',t('留出通道编号','Held-out ID'),id,DESIGN,END-1,1)],
    {archive:{path:'validation/transfer.json',report,replay}})
}
