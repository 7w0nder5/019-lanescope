import { fmt,metric,table,screen,line,curve,select,field } from './charts.mjs'

export function tiedPaths(t,r,options={}) {
  const rows=r.window,choices=rows.filter(x=>x.slope!==0).map(x=>x.i)
  const sample=options.tieIndex??choices[0],change=options.tieChange??0
  if (!choices.includes(sample)||!Number.isFinite(change)||Math.abs(change)>.25)
    throw RangeError('Observation perturbation')
  const shift=rows.find(x=>x.i===sample).slope*change
  const axis=t('载荷符号序号','Payload index')
  const x=rows.map(r=>r.i)
  const series=(name,f)=>curve(name,x,rows.map(f),{points:true})
  const observation=r=>r.observation+(r.i===sample?change:0)
  const sum=r=>r.prefix+(r.i>=sample?shift:0)
  const gap=r=>r.gap+(r.i===sample?shift:0)
  const js='A · JS',cpp='B · C++'
  const units=t('电平','Level')
  return screen([metric(t('A 错误位','A bit errors'),r.jsErrors),metric(t('B 错误位','B bit errors'),r.independentErrors),
    metric(t('总距离差 A − B','Total gap A − B'),fmt(shift,6)),
    metric(t('较近路径','Closer path'),shift===0?t('等距','Tie'):shift<0?'A':'B')],
    [line(t('平方距离差','Squared cost gap'),axis,'A − B',[series(t('累计','Cumulative'),sum),series(t('当前','Local'),gap)]),
     line(t('观测与预测','Predictions'),axis,units,[series(t('观测','Observed'),observation),series(js,r=>r.left),series(cpp,r=>r.right)]),
     line(t('符号判决','Decisions'),axis,'PAM4',[series('TX',r=>r.tx),series(js,r=>r.a),series(cpp,r=>r.b)])],
    table(['UI','ADC','TX',js,cpp,t('观测','Observed'),t('局部差','Local gap'),t('累计差','Total gap')],
      rows.map(r=>[r.i,r.code,r.tx,r.a,r.b,fmt(observation(r),6),fmt(gap(r),6),fmt(sum(r),6)])),
    t('50895 / 0。原始观测在 1475–1478 相同，四个预测电平只改变顺序，两条路径的平方距离严格相等。扰动作用于均衡后的一个观测，只重评这两条固定路径，错误位数保持原值。',
      '50895 / 0. Observations 1475–1478 coincide. Reordering four predictions leaves the squared cost exactly equal. A change affects one equalized observation and rescores only these two fixed paths. The original error counts stay fixed.'),
    [select('tieIndex',t('观测序号','Observation'),sample,choices),
     field('tieChange',t('电平变化','Level shift'),change,-.25,.25,.01)])
}
