import { fmt,probability,percent,integer,metric,table,curve,line,grid,field,screen,barPlot } from './charts.mjs'
import { range,series,zeroLimit,percentile,total } from '../src/math.mjs'
import { simulateFeedback,blockRisk,tiltedTail,rareBursts } from '../src/feedback.mjs'
import { bootstrapErrors,chainCase,sweepFeedback } from '../src/analysis.mjs'

function confidence(ctx) {
  const {link:{config:c,rx},t,options:o}=ctx
  const size=o.groupSize??64
  const stats=bootstrapErrors(rx.dfe.bits,size,c.seed)
  const n=rx.dfe.bits.length
  const x=series(100,i=>Math.round(10**(2+12*i/99)))
  const cuts=range(101,0,0.01)
  const row=(name,limits)=>[name,...limits.map(probability)]
  const bounds=stats.interval
  const estimates=cuts.map(p=>percentile(stats.draws,p))
  return screen([metric(t('载荷比特','Bits'),integer(n)),metric(t('错误位','Errors'),stats.k),
    metric(t('观测 BER','Observed BER'),probability(stats.ber)),metric(t('零错上界','Zero-count limit'),probability(zeroLimit(n)))],
    [line(t('零错误界限','Zero-error bound'),'log₁₀ N',t('单侧上界','Upper bound'),[0.9,0.95,0.99].map(p=>curve(percent(p),x.map(Math.log10),x.map(n=>zeroLimit(n,p)))),{marker:Math.log10(n),logY:true,floor:1e-15}),
     line(t('按块重抽样','Block bootstrap'),t('分位数','Quantile'),'BER',[curve('BER',cuts,estimates)])],
    table([t('95% 区间','95% interval'),t('下界','Lower'),t('上界','Upper')],
      [row('Wilson',stats.independent),row(t('移动块法','Moving blocks'),bounds)]),
    t('零错上界假设独立比特且没有观测到错误。图中按块重抽 1,024 次，保留相邻比特。没有观测错误时，重抽样无法估计未出现的错误。','The zero-count limit assumes independent bits and no observed errors. The 1,024 circular block resamples retain adjacent bits. They cannot infer unseen errors when the sample is clean.'),
    [field('groupSize',t('块长','Block length'),size,1,1024,1,'UI')])
}

export function statistics(ctx) {
  const {id,link:{config:c},memo,t,options:o}=ctx
  const m=metric,p=probability
  if (id==='confidence') return confidence(ctx)
  if (id==='importance') {
    const z=o.z??7
    const r=tiltedTail(z,65536,c.seed)
    const n=r.progress.map(v=>v.n)
    const compare=[curve(t('加权','Tilted'),n,r.progress.map(v=>v.tilted)),curve(t('解析','Analytic'),n,n.map(()=>r.exact),{dash:true})]
    return screen([m('Q('+z+')',p(r.exact)),m(t('普通抽样','Direct'),p(r.plain)),m(t('加权抽样','Tilted'),p(r.tilted)),m(t('标准误','Std. error'),p(r.standardError))],
      [line(t('收敛','Convergence'),t('样本数','Samples'),'P(Z ≥ z)',compare),
       line(t('相对误差','Relative error'),t('样本数','Samples'),'%',[curve('Δ',n,r.progress.map(v=>100*(v.tilted/r.exact-1)))])],
      table(['N',t('普通抽样','Direct'),t('加权抽样','Tilted'),t('相对误差','Relative error')],
        r.progress.filter((v,i)=>i%15===0||v.n===65536).map(v=>[integer(v.n),p(v.plain),p(v.tilted),percent(v.tilted/r.exact-1)])),
      t('独立标准高斯尾实验。两个估计量使用同一组随机数。加权值由偏置后的采样分布与原密度的比值校正。','A separate standard Gaussian tail experiment. Both estimates use common random numbers. The tilted estimator weights samples by the target density divided by the proposal density.'),
      [field('z',t('门限','Threshold'),z,1,12,0.25,'σ')])
  }
  const {q,chain:a}=memo('chain',()=>chainCase(c))
  const notice=t('这是独立的单后游标 PAM4 模型。假定独立等概率符号与高斯噪声，门限 10⁻³ 仅用于实验。','This independent one-postcursor model uses equiprobable IID PAM4 and Gaussian noise. The 10⁻³ threshold is illustrative.')
  const x=range(7,-3)
  if (id==='markov') {
    const sim=memo('simulation',()=>simulateFeedback(q,262144,c.seed))
    const labels=[t('直判','Raw'),t('理想','Oracle'),'DFE',t('抽样','MC')]
    const estimates=[a.raw,a.ideal,a.ber,sim.ber]
    return screen([m(t('正确历史','Oracle BER'),p(a.ideal)),m('DFE BER',p(a.ber),'','signal'),
      m(t('放大倍数','Amplification'),fmt(a.ber/a.ideal),'×'),m(t('平均突发','Mean burst'),fmt(a.burst),'UI')],
      [barPlot(t('误码对照','BER'),t('路径','Path'),'BER',labels,[['BER',estimates]],{logY:true,floor:Math.max(1e-30,Math.min(a.ideal,a.ber)*0.1)}),
       line(t('突发生存','Burst survival'),t('连续长度','Length'),'P(L ≥ n)',[curve('DFE',range(a.survival.length,1),a.survival)],{logY:true,floor:1e-16})],
      table([t('参数','Parameter'),t('值','Value'),t('含义','Meaning')],[
        ['g',fmt(q.gain,6),t('主抽头','Main cursor')],['h',fmt(q.tap,6),t('后游标','Postcursor')],
        ['σ',fmt(q.sigma,6),t('噪声标准差','Noise deviation')],['b',fmt(q.bias,6),t('直流偏移','Offset')],
        ['T',q.b.map(x=>fmt(x)).join(' / '),t('判决门限','Thresholds')],['MC',p(sim.ber),t('262,144 符号','262,144 symbols')],
        ['10⁻³',a.ideal<=1e-3&&a.ber>1e-3?t('结论翻转','Flip'):t('一致','Agree'),t('正确历史与 DFE','Oracle vs DFE')]]),notice)
  }
  if (id==='states') {
    const live=memo('simulation',()=>simulateFeedback(q,262144,c.seed))
    const mass=series(7,i=>live.counts[i]/live.n)
    const z=Array.from(x,(_,j)=>series(7,i=>a.transition[i][j]))
    return screen([m(t('正确状态','Correct mass'),p(a.pi[3])),m('SER',p(a.ser)),m(t('迭代','Iterations'),a.iterations),m(t('残差','Residual'),p(a.residual))],
      [grid(t('转移矩阵','Transition'),t('下一状态','Next state'),t('当前状态','Present state'),x,x,z,{discrete:true,xRange:[-3.5,3.5],yRange:[-3.5,3.5]}),
       line(t('稳态分布','Stationary law'),t('误差状态','Error state'),'P',[curve('π',x,a.pi,{points:true}),curve('MC',x,mass,{points:true})],{logY:true,floor:1e-12})],
      table([t('状态','State'),'π','MC',t('条件 BER','Conditional BER'),'ΣP'],Array.from(x,(v,i)=>[v,p(a.pi[i]),p(mass[i]),p(a.loss[i]),fmt(total(a.transition[i]))])),
      t('状态为上一判决电平减去真实电平后除以二。仅在消除抽头匹配时，这七个状态才足够。','State is half the previous decision error in level units. This seven-state reduction requires matched cancellation.'))
  }
  if (id==='sensitivity') {
    const r=memo('cancelSweep',()=>sweepFeedback(q))
    const rows=Array.from(r.factors,(v,i)=>[fmt(v),fmt(v*q.tap,5),p(r.ber[i]),fmt(r.ber[i]/a.ber)])
    return screen([m(t('实际后游标','Postcursor'),fmt(q.tap)),m(t('网格最优比例','Grid minimum'),fmt(r.factors[r.index]),'×'),m(t('最低 BER','Min BER'),p(r.ber[r.index])),m(t('匹配 BER','Matched BER'),p(a.ber))],
      [line(t('失配扫描','Mismatch'),t('反馈 / 后游标','Feedback / postcursor'),'BER',[curve('DFE',r.factors,r.ber)],{marker:1,logY:true,floor:1e-18})],
      table([t('比例','Ratio'),t('反馈系数','Feedback'),'BER',t('相对匹配','Relative to match')],rows),notice)
  }
  if (id==='risk') {
    const r=memo('risk',()=>blockRisk(a,c.block,c.budget))
    const count=range(c.budget+2)
    const label=i=>i>c.budget?'>'+c.budget:i
    return screen([m(t('每块位数','Bits per block'),2*c.block),m(t('预算','Budget'),c.budget,'bit'),m(t('相关超限','Correlated'),p(r.exceed)),m(t('独立超限','Independent'),p(r.independent))],
      [line(t('错误位数分布','Count law'),t('错误位数','Bit errors'),'P',[curve('DFE',count,r.pmf,{points:true}),curve('IID',count,r.iid,{points:true})],{logY:true,floor:1e-16})],
      table([t('错误位数','Bit errors'),'DFE','IID'],Array.from(count,i=>[label(i),p(r.pmf[i]),p(r.iid[i])])),
      t('最后一列横坐标代表所有超过预算的事件。这里计算连续比特块的错误总数，RS 解码另按受损符号数处理。','The last point groups all outcomes over budget. This experiment counts bit errors. RS decoding counts damaged symbols separately.'))
  }
  if (id==='rare') {
    const r=memo('rare',()=>rareBursts(q,8192,c.seed))
    const n=r.progress.map(a=>a.cycles)
    return screen([m(t('解析 BER','Exact BER'),p(a.ber)),m(t('周期估计','Renewal BER'),p(r.ber)),m(t('标准误','Std. error'),p(r.standardError)),m(t('启动概率','Launch probability'),p(r.mass))],
      [line(t('再生抽样','Renewal'),t('完整突发数','Complete bursts'),'BER',[
        curve(t('估计','Estimate'),n,r.progress.map(v=>v.ber)),curve(t('解析','Exact'),n,n.map(()=>a.ber),{dash:true})])],
      table([t('突发数','Bursts'),'BER',t('相对误差','Relative error')],r.progress.filter((u,i)=>i%12===0||u.cycles===8192).map(v=>[integer(v.cycles),p(v.ber),percent(v.ber/a.ber-1)])),
      t('直接抽取首次判错的符号对，后续噪声按原始分布生成，直到判决正确。分母包括等待首次判错的平均时间。','Draw an initial error pair and follow natural noise until the first correct decision. The denominator includes mean waiting time to launch.'))
  }
  throw RangeError('Statistical instrument')
}
