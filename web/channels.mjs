import { fmt,percent,integer,metric,table,curve,line,select,screen,barPlot } from './charts.mjs'
import { SPS } from '../src/physical.mjs'
import { topologyProfile,frequencyDiagnostics,pulsePeaks,timeDomainDiagnostics,fixtureClosure,measurementEvidence } from '../src/diagnostic.mjs'

const db=pair=>20*Math.log10(Math.max(1e-15,Math.hypot(...pair)))
const source=(value,t)=>value==='measured'?t('导入测量网络','Imported measured network'):t('内建仿真板','Built-in simulated board')
const sparse=(values,n=8)=>values.filter((_,i)=>i%Math.max(1,Math.floor(values.length/n))===0)
const at=(values,index)=>{
  const left=Math.floor(index),fraction=index-left
  return (values[left]??0)*(1-fraction)+(values[left+1]??0)*fraction
}

export function channels(ctx) {
  const {id,t,options:o,link,memo,evidence}=ctx
  const m=metric,c=link.config
  if (id==='topology') {
    const p=memo('channel-topology',()=>topologyProfile(c))
    return screen([m(t('总长度','Total length'),fmt(p.lengthM*1e3),'mm'),m(t('参考阻抗','Reference'),p.referenceOhm,'Ω'),m(t('网络元件','Elements'),p.rows.length),m(t('阻抗阶跃','Impedance step'),fmt(c.stepZ),'Ω')],
      [line(t('走线阻抗','Trace impedance'),t('距离','Distance · mm'),t('阻抗','Impedance · Ω'),[curve('Z0',p.x.map(x=>x*1e3),p.impedanceOhm,{step:true,color:0})])],
      table(['#',t('类型','Kind'),t('起点 · mm','Start · mm'),t('终点 · mm','End · mm'),t('参数值','Value')],p.rows.map((r,i)=>[i+1,r.kind,fmt(r.startM*1e3),fmt(r.endM*1e3),fmt(r.value)])),
      t('几何与阻抗来自内建分段传输线，封装与过孔按物理位置列出。','Geometry and impedance come from the built-in segmented line. Package and via elements are listed at their physical positions.'))
  }
  if (id==='response'||id==='smith') {
    const d=memo('channel-frequency',()=>frequencyDiagnostics(link)),ghz=d.frequencyHz.map(x=>x/1e9),label=source(d.source,t)
    const rows=sparse(ghz).map(x=>{const i=ghz.indexOf(x);return [fmt(x),fmt(d.insertionDb[i]),fmt(d.returnDb[i]),fmt(d.groupDelayS[i]*1e9)]})
    if (id==='smith') return screen([m(t('数据来源','Source'),label),m(t('频点','Frequency points'),integer(d.points)),m(t('最大奇异值','Max singular value'),fmt(Math.max(...d.powerGain))),m(t('最大互易误差','Max reciprocity error'),fmt(Math.max(...d.reciprocity)))],
      [line(t('输入反射轨迹','Input reflection locus'),'Re Γ','Im Γ',[curve('S11',d.s11.map(x=>x[0]),d.s11.map(x=>x[1]),{points:true,color:0})],{smith:true,xRange:[-1,1],yRange:[-1,1]})],
      table([t('频率 · GHz','Frequency · GHz'),'S21 · dB','S11 · dB',t('群时延 · ns','Group delay · ns')],rows),
      t('轨迹直接绘制反射系数。无源性和互易性诊断保持导入数据的原始状态。','The locus plots reflection coefficient directly. Passivity and reciprocity diagnostics preserve the imported data as supplied.'))
    return screen([m(t('数据来源','Source'),label),m(t('频点','Frequency points'),integer(d.points)),m(t('奈奎斯特插损','Nyquist loss'),fmt(link.data.pulse.il),'dB'),m(t('最近频点群时延','Nearest-bin group delay'),fmt(d.groupDelayAtNearestS*1e9),'ns')],
      [line(t('散射幅度','Scattering magnitude'),t('频率','Frequency · GHz'),'dB',[curve('S21',ghz,d.insertionDb,{color:0}),curve('S11',ghz,d.returnDb,{color:1})]),line(t('群时延','Group delay'),t('频率','Frequency · GHz'),'ns',[curve('τg',ghz,d.groupDelayS.map(x=>x*1e9),{color:2})])],
      table([t('频率 · GHz','Frequency · GHz'),'S21 · dB','S11 · dB',t('群时延 · ns','Group delay · ns')],rows),
      t('导入网络保持原始频率网格。群时延来自展开后的 S21 相位差分。','Imported networks keep their original frequency grid. Group delay is differentiated from unwrapped S21 phase.'))
  }
  if (id==='pulse') {
    const p=link.data.pulse,peaks=pulsePeaks(p),fullCount=Math.min(257,p.time.length)
    const full=Array.from({length:fullCount},(_,i)=>Math.round(i*(p.time.length-1)/(fullCount-1)))
    const focus=Array.from({length:p.time.length},(_,i)=>i).filter(i=>Math.abs(p.time[i])<=6)
    const plot=(title,take)=>line(title,t('时间','Time · UI'),t('幅度','Amplitude'),[
      curve(t('均衡前','Before CTLE'),take.map(i=>p.time[i]),take.map(i=>p.rawPulse[i]),{color:1}),
      curve(t('均衡后','After CTLE'),take.map(i=>p.time[i]),take.map(i=>p.rxPulse[i]),{color:0}),
      curve(t('串扰脉冲','Crosstalk pulse'),take.map(i=>p.time[i]),take.map(i=>p.crossPulse[i]),{color:2})])
    return screen([m(t('传播时延','Bulk delay'),fmt(p.delay*1e9),'ns'),m(t('均衡后真峰值','True RX peak'),fmt(peaks.rx)),m(t('均衡前真峰值','True raw peak'),fmt(peaks.raw)),m(t('串扰真峰值','True crosstalk peak'),fmt(peaks.cross))],
      [plot(t('中心脉冲响应','Focused pulse response'),focus),plot(t('全窗口脉冲响应','Full-window pulse response'),full)],
      table([t('量','Quantity'),t('数值','Value'),t('单位','Unit')],[[t('采样间隔','Sample interval'),fmt(p.dt*1e12),'ps'],[t('上升时间','Rise time'),fmt(p.rise),'ps'],[t('插损','Insertion loss'),fmt(p.il),'dB'],[t('噪声增益','Noise gain'),fmt(p.noiseGain),'×']]),
      t('真峰值扫描完整数组。中心图聚焦正负 6 UI，全窗口图保留远端游标和数值尾部。','True peaks scan the complete arrays. The focused plot spans about ±6 UI and the full-window plot retains distant cursors and numerical tails.'))
  }
  if (id==='tdr'||id==='locate') {
    const window=o.window??'hann',d=memo('channel-tdr-'+window,()=>timeDomainDiagnostics(link,window)),mm=d.distanceM.map(x=>x*1e3)
    const fault=d.fault?.distanceM*1e3,label=source(d.source,t),marker=Number.isFinite(fault)?fault:undefined
    if (id==='locate') return screen([m(t('TDR 来源','TDR source'),label),m(t('定位距离','Located distance'),fmt(fault),'mm'),m(t('几何位置','Geometry position'),fmt(c.length*c.fault/100),'mm'),m(t('反射系数','Reflection'),fmt(d.fault?.reflection))],
      [line(t('反射变化定位','Discontinuity location'),t('距离','Distance · mm'),'Γ',[curve('Γ',mm,d.reflection,{color:0})],{marker})],
      table([t('项目','Item'),t('数值','Value'),t('说明','Meaning')],[[t('估计距离','Estimate'),fmt(fault)+' mm',t('最大有限反射变化','Largest finite reflection change')],[t('仿真几何','Simulated geometry'),fmt(c.length*c.fault/100)+' mm',t('只对内建板可知','Known only for the built-in board')],[t('窗口','Window'),window,t('频域加窗','Frequency taper')]]),
      t('只有从直流开始的等间距频率网格可直接形成 TDR。其他网格显示当前配置的内建板模型。','Only a frequency grid uniform from DC can directly form a TDR. Other grids show the built-in board model for the current configuration.'),[select('window',t('频域窗','Frequency window'),window,['rect','hann','blackman'])])
    return screen([m(t('TDR 来源','TDR source'),label),m(t('时间分辨率','Time resolution'),fmt(d.sampleIntervalS*1e12),'ps'),m(t('峰值距离','Peak distance'),fmt(fault),'mm'),m(t('峰值阻抗','Peak impedance'),fmt(d.fault?.impedanceOhm),'Ω')],
      [line('TDR',t('距离','Distance · mm'),t('表观阻抗','Apparent impedance · Ω'),[curve('Z',mm,d.impedanceOhm,{color:0})]),line(t('累积反射','Cumulative reflection'),t('距离','Distance · mm'),'Γ',[curve('Γ',mm,d.reflection,{color:1})])],
      table([t('窗口','Window'),t('来源','Source'),t('样本数','Samples')],[[window,label,d.timeS.length]]),t('表观阻抗来自 S11 的有限带宽逆变换。','Apparent impedance comes from a finite-bandwidth inverse transform of S11.'),[select('window',t('频域窗','Frequency window'),window,['rect','hann','blackman'])])
  }
  if (id==='fixture') {
    const d=memo('channel-fixture',()=>fixtureClosure(c)),ghz=d.frequencyHz.map(x=>x/1e9)
    const maxUncertainty=Math.max(...d.uncertaintyS21),rows=sparse(ghz,7).map(value=>{const i=ghz.indexOf(value);return [fmt(value),d.uncertaintyS21[i].toExponential(2),d.confidence95S21[i].toExponential(2)]})
    return screen([m(t('重复测量','Repeated measurements'),d.repeatCount),m(t('自由度','Degrees of freedom'),d.degreesOfFreedom),m(t('S21 最大标准不确定度','Max S21 standard uncertainty'),maxUncertainty.toExponential(2)),m(t('回代最大误差','Closure max error'),d.closureError.toExponential(2))],
      [line(t('夹具去嵌','Fixture de-embedding'),t('频率','Frequency · GHz'),'S21 · dB',[curve(t('夹具内测量','Measured through fixtures'),ghz,d.measuredS21.map(db),{color:1}),curve(t('恢复 DUT','Recovered DUT'),ghz,d.recoveredS21.map(db),{color:0})]),
       line(t('重复测量不确定度','Repeatability uncertainty'),t('频率','Frequency · GHz'),t('复数幅度','Complex magnitude'),[curve(t('标准不确定度','Standard uncertainty'),ghz,d.uncertaintyS21,{color:2}),curve(t('95% 正态近似半宽','95% normal half-width'),ghz,d.confidence95S21,{color:3})])],
      table([t('频率 · GHz','Frequency · GHz'),t('S21 标准不确定度','S21 standard uncertainty'),t('95% 半宽','95% half-width')],rows),
      t('内建模型固定左右夹具和被测件（DUT）的参数。给八次模拟测量分别加入微扰，逐次去嵌，再由样本标准差计算重复性不确定度。','The built-in left and right fixtures and the device under test (DUT) have fixed parameters. The simulation de-embeds eight perturbed measurements separately and uses their sample standard deviation to estimate repeatability uncertainty.'))
  }
  if (id==='measured') {
    const d=memo('channel-measurements',()=>measurementEvidence(evidence)),r=d.paths.slice(0,12)
    return screen([m(t('公开测量文件','Measured files'),integer(d.sources.reduce((s,x)=>s+x.files,0))),m(t('频率行','Frequency rows'),integer(d.frequencies)),m(t('复数值','Complex values'),integer(d.complexValues)),m('scikit-rf',d.skrf)],
      [line(t('代表路径插损','Representative insertion loss'),t('频率','Frequency · GHz'),'Loss · dB',d.sources.map((x,i)=>curve(x.source,x.bandsGHz,x.lossDb,{color:i}))),barPlot(t('回放误码','Replay bit errors'),t('路径','Path'),t('错误位','Bit errors'),r.map((_,i)=>String(i+1)),[['ADC',r.map(x=>x.adc)],['DFE',r.map(x=>x.dfe)]])],
      table([t('来源','Source'),t('文件','Files'),t('频率行','Rows'),t('最大复数差','Max complex delta')],d.sources.map(x=>[x.source,x.files,integer(x.rows),x.maxComplexError.toExponential(2)])),
      t('插损来自公开测量，误码数来自仿真。这里显示前 12 条路径的回放结果，全部 17 条见「实测回放」。','Insertion loss comes from measurements. Bit errors come from simulated payloads. This plot covers the first 12 paths. See Measurement replay for all 17.'))
  }
  if (id==='coupling') {
    const p=link.data.pulse,gain=10**(c.coupling/20),shift=c.skew*SPS
    const cross=p.crossPulse.map((_,i)=>gain*at(p.crossPulse,i-shift))
    const peak=Math.max(...cross.map(Math.abs)),main=Math.max(...p.rxPulse.map(Math.abs))
    const full=Array.from({length:p.time.length},(_,i)=>i)
    const plot=(name,indices)=>line(name,t('时间','Time · UI'),t('幅度','Amplitude'),[
      curve(t('主通道','Victim'),indices.map(i=>p.time[i]),indices.map(i=>p.rxPulse[i]),{color:0}),
      curve(t('干扰源','Aggressor'),indices.map(i=>p.time[i]),indices.map(i=>cross[i]),{color:1})])
    return screen([m(t('耦合设置','Coupling setting'),fmt(c.coupling),'dB'),m(t('相对时延','Relative delay'),fmt(c.skew),'UI'),m(t('串扰峰值','Crosstalk peak'),fmt(peak)),m(t('峰值比','Peak ratio'),percent(peak/Math.max(1e-15,main)))],
      [plot(t('主通道与干扰脉冲','Victim and aggressor pulses'),full.filter(i=>Math.abs(p.time[i])<=6)),
       plot(t('完整窗口','Full window'),full)],
      table([t('分量','Component'),t('峰值','Peak'),t('来源','Source')],[[t('主通道','Victim'),fmt(main),t('当前链路','Current link')],[t('相邻串扰','Crosstalk'),fmt(peak),t('独立干扰流','Independent aggressor')]]),
      t('在「噪声与抖动」中改变耦合与时延。峰值来自完整窗口，按幅度比换算 dB。','Change coupling and skew under Noise & jitter. Peaks use the full window. Coupling in dB refers to amplitude.'))
  }
  throw RangeError('Channel instrument')
}
