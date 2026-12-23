import { fmt,probability,percent,integer,metric,table,curve,line,screen,barPlot,sampleRows } from './charts.mjs'
import { range,series,rms } from '../src/math.mjs'
import { hardwareReplay } from '../src/equalizer.mjs'
import { compareTraining,tuneReceiver,lagProfile } from '../src/analysis.mjs'

export function digital(ctx) {
  const {id,t,link,memo}=ctx
  const {config:c,data,clock,rx}=link
  const {eq}=rx.dfe
  const m=metric,bit=t('错误位','Bit errors')
  const name=t('抽头','Tap'),train=t('训练符号','Training symbols')
  const tg=t('系数','Weight')
  const branches=t('前馈 / 反馈','FFE / DFE')
  const topology=eq.ffe+' / '+eq.dfe
  const history=eq.history
  if (id==='taps') {
    const w=[...eq.forward,...eq.feedback]
    const labels=w.map((_,i)=>i<eq.ffe?'F'+i:'D'+(i-eq.ffe+1))
    const tableRows=w.map((v,i)=>[labels[i],i<eq.ffe?'ADC':'PAM4',i<eq.ffe?eq.delay-i:eq.ffe-i-1,fmt(v,6)])
    return screen([m(branches,topology),m(t('延迟','Delay'),eq.delay,'UI'),m('‖FFE‖₂',fmt(eq.noiseEnhancement)),m('EVM',percent(rx.dfe.evm))],
      [barPlot(t('权重','Weights'),name,tg,labels,[[tg,w]]),
       line(t('累积能量','Cumulative energy'),name,'Σ |w|²',[curve('FFE',range(eq.ffe),series(eq.ffe,j=>eq.forward.slice(0,j+1).reduce((e,x)=>e+x*x,0)),{points:true})])],
      table([name,t('输入','Input'),t('相对时刻','Offset')+' / UI',tg],tableRows),
      t('F0 读取最新 ADC 样本。D1 是最近判决，显示的系数在求和时取负。前馈范数对应白噪声的幅度增益。','F0 reads the latest sample. D1 is the last decision and is subtracted. The FFE norm is the white-noise amplitude gain.'))
  }
  if (id==='convergence') {
    const n=history.map(x=>x.n),weights=history.at(-1).weights
    const selected=Array.from(weights.keys()).sort((a,b)=>Math.abs(weights[b])-Math.abs(weights[a])).slice(0,5)
    const tracks=selected.map(i=>curve(i<eq.ffe?'F'+i:'D'+(i-eq.ffe+1),n,history.map(p=>p.weights[i])))
    const widths=history.map(p=>Math.hypot(...p.weights))
    return screen([m(t('算法','Method'),c.algorithm),m(train,integer(eq.rows)),m(t('训练 RMSE','Train RMSE'),fmt(Math.sqrt(eq.mse))),m(t('最终范数','Final norm'),fmt(widths.at(-1)))],
      [line(t('学习曲线','Learning'),train,'RMSE',[curve(c.algorithm,n,history.map(p=>p.error))],{logY:true,floor:1e-5}),
       line(t('主要抽头','Main taps'),train,tg,tracks)],
      table([train,'RMSE','‖w‖₂'],history.map((p,i)=>[p.n,fmt(p.error,5),fmt(widths[i],5)])),
      t('QR 每个记录块结束时更新，NLMS 和 RLS 逐符号更新。曲线按更新前误差计算。','QR updates at each checkpoint. NLMS and RLS update per symbol. Errors are measured before the update.'))
  }
  if (id==='adaptation') {
    const paths=memo('adaptation',()=>compareTraining(link))
    const best=paths.reduce((a,b)=>a.metrics.evm<=b.metrics.evm?a:b)
    return screen([m(t('最低 EVM','Lowest EVM'),best.algorithm),m('EVM',percent(best.metrics.evm)),m(bit,best.metrics.bitErrors),m(train,c.training)],
      [line(t('学习曲线','Learning'),train,'RMSE',paths.map(r=>curve(r.algorithm,r.eq.history.map(v=>v.n),r.eq.history.map(v=>v.error))),{logY:true,floor:1e-6}),
       barPlot(t('载荷误码','Payload errors'),t('算法','Method'),bit,paths.map(r=>r.algorithm),[[bit,paths.map(r=>r.metrics.bitErrors)]])],
      table([t('算法','Method'),'RMSE','EVM',bit,'BER'],paths.map(r=>[r.algorithm,fmt(Math.sqrt(r.eq.mse)),percent(r.metrics.evm),r.metrics.bitErrors,probability(r.metrics.ber)])),
      t('各算法使用相同抽头结构并在载荷期间冻结。按载荷 EVM 排序只用于对比。','All methods share one tap layout and freeze at the payload boundary. The EVM ranking is descriptive.'))
  }
  if (id==='residual') {
    const names=['ADC','FFE','DFE']
    const profile=[rx.adc,rx.linear,rx.dfe].map(x=>lagProfile(rx.expected,x.error))
    return screen([m(t('峰值相关','Peak correlation'),fmt(profile[2].peak)),m(t('对应滞后','Lag'),profile[2].lag,'UI'),m('EVM',percent(rx.dfe.evm)),m('SNR',fmt(rx.dfe.snr,2),'dB')],
      [line(t('互相关','Correlation'),t('滞后 · UI','Lag · UI'),'ρ',profile.map((r,i)=>curve(names[i],r.lags,r.correlation,{points:true})))],
      table(['UI',...names],Array.from(profile[0].lags,(k,i)=>[k,...profile.map(r=>fmt(r.correlation[i],4))])),
      t('正滞后表示较早发送的符号。中心相关同时包含缩放偏差，周期码型自身也会形成旁峰。','Positive lag refers to earlier symbols. Zero lag includes gain error. Periodic data can create sidelobes.'))
  }
  if (id==='optimize') {
    const r=memo('tune',()=>tuneReceiver(link))
    const {ffe,dfe}=r.selected
    const layouts=[3,5,7,9,11,15],depths=[0,1,2,4,6]
    return screen([m(branches,ffe+' / '+dfe),m(t('验证 EVM','Holdout EVM'),percent(r.selected.error)),m(t('当前错误','Current errors'),rx.dfe.bitErrors),m(t('调优后错误','Tuned errors'),r.metrics.bitErrors)],
      [line(t('结构扫描','Structure sweep'),'FFE',t('验证 EVM','Holdout EVM'),depths.map(d=>curve('DFE '+d,layouts,r.rows.filter(x=>x.dfe===d).map(x=>x.error),{points:true})))],
      table(['FFE','DFE',t('训练 RMSE','Fit RMSE'),t('验证 EVM','Holdout EVM'),'BER'],r.rows.slice().sort((a,b)=>a.error-b.error).map(x=>[x.ffe,x.dfe,fmt(x.training),percent(x.error),probability(x.ber)])),
      t('前 70% 训练符号拟合，末端保留 7 个保护符号。按验证 EVM 选择结构，再用完整训练段重拟合。载荷改善没有保证。','Fit the first 70% and guard the final seven training symbols. Select by validation EVM, then refit on the full preamble. Payload improvement is not guaranteed.'),
      [],{apply:{ffe,dfe}})
  }
  const h=memo('hardware',()=>hardwareReplay(c,data,clock))
  if (id==='arithmetic') {
    const residual=h.fixed.out.map((x,i)=>x-h.floating.out[i])
    const offset=h.fixed.decisions.findIndex((v,i)=>v!==h.floating.decisions[i])
    const x=sampleRows(c.count,100,Math.max(0,offset))
    const w=[...h.eq.forward,...h.eq.feedback]
    const q=[...h.ffeTapsQ14,...h.dfeTapsQ14]
    const traces=[curve(t('浮点','Float'),x,x.map(i=>h.floating.out[i])),curve('Q8',x,x.map(i=>h.fixed.out[i]),{dash:true})]
    return screen([m(t('输出差 RMS','Delta RMS'),fmt(rms(residual),5)),m(t('判决分歧','Disagreements'),h.tapDifferences),m(t('系数限幅','Clipped taps'),h.limited),m(t('乘加饱和','MAC saturation'),h.saturations)],
      [line(t('舍入残差','Residual'),t('符号序号','Symbol'),'Δ Q8',[curve('Δ',x,x.map(i=>residual[i]*256))]),
       line(t('输出叠加','Overlay'),t('符号序号','Symbol'),t('电平','Level'),traces)],
      table([name,t('浮点','Float'),'Q14',t('还原值','Scaled'),'Δ'],w.map((v,i)=>[i<4?'F'+i:'D'+(i-3),fmt(v,6),q[i],fmt(q[i]/16384,6),fmt(q[i]/16384-v,6)])),
      t('两条路径都从零历史开始，以完整前导预热。一次判决分歧也会改变后续反馈，残差包含传播效应。','Both paths warm up from zero history. Decision mismatches change later feedback, so residuals include propagation.'))
  }
  if (id==='pipeline') {
    const n=h.trace.map(r=>r.j)
    return screen([m(t('位宽','Datapath'),'16 → 18'),m(t('流水延迟','Latency'),1,t('周期','cycle')),m(bit,h.fixed.bitErrors),m('BER',probability(h.fixed.ber))],
      [line(t('流水输出','Output'),t('载荷周期','Payload cycle'),'Q8',[
        curve('ADC',n,h.trace.map(r=>r.sampleQ8),{step:true}),
        curve('MAC',n,h.trace.map(r=>r.result.equalizedQ8),{step:true}),
        curve('PAM4',n,h.trace.map(r=>r.result.levelQ8),{points:true})])],
      table(['UI','ADC','MAC',t('判决','Sliced'),'Gray','TX',bit],h.trace.map(r=>[r.j,r.sampleQ8,r.result.equalizedQ8,r.result.levelQ8,r.result.gray,r.referenceGray,r.result.bitErrors])),
      t('展示载荷起始 64 拍的位真回放。硬件端口始终就绪，参考判决门限为 −2、0、2。独立 RTL 验证另含反压和复位。','First 64 payload cycles with ready asserted. Thresholds are −2, 0 and 2. Separate RTL verification includes stalls and resets.'))
  }
  throw RangeError('Digital instrument')
}
