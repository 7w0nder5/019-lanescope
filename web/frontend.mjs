import { fmt,probability,percent,integer,metric,table,curve,line,grid,field,screen,barPlot,sampleRows } from './charts.mjs'
import { txFrequencyResponse,frontEndResponse,receiverNoiseBudget,adcDiagnostics,timingDiagnostics,loopTransfer,jitterSpectrum,jitterTolerance } from '../src/jitter.mjs'

const finite=x=>Number.isFinite(x)
const values=a=>Array.from(a,Number)

function linkContext(ctx) {
  if (!ctx||typeof ctx!=='object'||typeof ctx.t!=='function'||typeof ctx.memo!=='function'||!ctx.link)
    throw new TypeError('Front-end context')
  return ctx
}

function txPage(ctx) {
  const {t,link:{config:c,data},memo}=ctx
  const response=memo('frontend:tx',()=>txFrequencyResponse(c))
  const center=sampleRows(data.tx.length,48,data.payloadStart+20)
  const waveform=center.map(i=>data.tx[i])
  const symbols=center.map(i=>data.symbols[i])
  return screen([
    metric(t('主抽头','Main tap'),fmt(response.taps[1])),metric(t('预游标','Precursor'),fmt(response.taps[0])),
    metric(t('后游标','Postcursor'),fmt(response.taps[2])),metric(t('奈奎斯特增益','Nyquist gain'),fmt(response.magnitudeDb.at(-1)),'dB')
  ],[
    line(t('发送频率响应','TX frequency response'),t('归一化频率','Normalized frequency'),t('幅度','Magnitude'),[
      curve(t('幅度','Magnitude'),values(response.normalizedFrequency),values(response.magnitude),{color:0})]),
    line(t('发送符号波形','TX symbol waveform'),t('符号索引','Symbol index'),t('归一化电平','Normalized level'),[
      curve(t('原始 PAM4','Raw PAM4'),center,symbols,{step:true,color:1}),curve(t('预加重输出','Pre-emphasized'),center,waveform,{points:true,color:0})])
  ],table([t('抽头','Tap'),t('延迟','Delay'),t('系数','Coefficient')],[
    [t('预游标','Precursor'),'-1 UI',fmt(response.taps[0])],[t('主抽头','Main'),'0 UI',fmt(response.taps[1])],[t('后游标','Postcursor'),'+1 UI',fmt(response.taps[2])]
  ]),t('三抽头 FIR 直接使用当前发送预游标、主抽头和后游标。内电平缩放在滤波前应用。','The three-tap FIR uses the active precursor, main and postcursor coefficients. Inner-level scaling precedes filtering.'))
}

function ctlePage(ctx) {
  const {t,link:{config:c},memo}=ctx
  const response=memo('frontend:ctle',()=>frontEndResponse(c))
  const x=values(response.frequencyHz).map(v=>v/1e9)
  const at=Math.round((response.frequencyHz.length-1)/2)
  return screen([
    metric(t('高频提升','High-frequency boost'),fmt(c.boost),'dB'),metric(t('零点','Zero'),fmt(c.zero),'× Rs'),
    metric(t('接收极点','RX pole'),fmt(c.bandwidth),'× Rs'),metric(t('噪声增益','Noise gain'),fmt(ctx.link.data.pulse.noiseGain),'×')
  ],[line(t('模拟前端响应','Analog front-end response'),t('频率 · GHz','Frequency · GHz'),t('幅度','Magnitude'),[
    curve(t('低通','Low-pass'),x,values(response.pole),{color:0}),curve('CTLE',x,values(response.ctle),{color:1}),curve(t('组合','Combined'),x,values(response.combined),{color:2})
  ])],table([t('路径','Path'),t('直流','DC'),t('半符号率','0.5 Rs'),t('符号率','1.0 Rs')],[
    [t('低通','Low-pass'),fmt(response.pole[0]),fmt(response.pole[at]),fmt(response.pole.at(-1))],
    ['CTLE',fmt(response.ctle[0]),fmt(response.ctle[at]),fmt(response.ctle.at(-1))],
    [t('组合','Combined'),fmt(response.combined[0]),fmt(response.combined[at]),fmt(response.combined.at(-1))]
  ]),t('响应由当前零点、提升量、接收极点和上升时间计算，不包含信道损耗。','The response is computed from the active zero, boost, receive pole and rise time, without channel loss.'))
}

function noisePage(ctx) {
  const {t,memo}=ctx
  const budget=memo('frontend:noise',()=>receiverNoiseBudget(ctx.link))
  const names=[t('信号','Signal'),t('串扰','Crosstalk'),t('输入噪声','Input noise'),t('量化残差','Quantization')]
  const rmsValues=[budget.rms.signal,budget.rms.crosstalk,budget.rms.noise,budget.rms.quantization]
  const indices=sampleRows(budget.sampleCount,96,48)
  const component=(label,data,color)=>curve(label,indices,indices.map(i=>data[i]),{color})
  return screen([
    metric(t('信号 RMS','Signal RMS'),fmt(budget.rms.signal)),metric(t('串扰 RMS','Crosstalk RMS'),fmt(budget.rms.crosstalk)),
    metric(t('噪声 RMS','Noise RMS'),fmt(budget.rms.noise)),metric(t('量化 RMS','Quantization RMS'),fmt(budget.rms.quantization))
  ],[
    barPlot(t('采样点噪声预算','Sampled noise budget'),t('分量','Component'),'RMS',names,[[t('实测 RMS','Measured RMS'),rmsValues]]),
    line(t('采样分量','Sampled components'),t('载荷符号','Payload symbol'),t('归一化电平','Normalized level'),[
      component(names[1],budget.series.crosstalk,1),component(names[2],budget.series.inputNoise,2),component(names[3],budget.series.quantization,3)])
  ],table([t('分量','Component'),'RMS',t('相对信号','Relative to signal')],names.map((name,i)=>[name,fmt(rmsValues[i]),percent(rmsValues[i]/budget.rms.signal)])),
  t('各项在真实采样时刻单独取样。量化残差是量化输出减去未量化 ADC 输入。','Components are sampled at the actual sampling instants. Quantization residual is decoded ADC output minus the unquantized ADC input.'))
}

function adcPage(ctx) {
  const {t,memo,link:{clock,config:c}}=ctx
  const d=memo('frontend:adc',()=>adcDiagnostics(ctx.link))
  const labels=values(rangeLabels(d.counts.length))
  return screen([
    metric(t('分辨率','Resolution'),d.bits,'bit'),metric('LSB',fmt(d.lsb)),
    metric(t('削顶样本','Clipped samples'),integer(d.clipped)),metric('SQNR',fmt(d.sqnrDb),'dB')
  ],[line(t('ADC 码直方图','ADC code histogram'),t('码字','Code'),t('计数','Samples'),[
    curve(t('载荷','Payload'),labels,values(d.counts),{bars:true,color:0})])],
  table([t('量','Quantity'),t('值','Value'),t('单位','Unit')],[
    [t('总码字','Total codes'),d.codes,''],[t('已占用码字','Occupied codes'),d.occupied,''],[t('满量程','Full scale'),'±'+fmt(c.fullScale),''],[t('量化误差 RMS','Quantization error RMS'),fmt(d.quantizationRms),'']
  ]),t('中升型量化器报告真实载荷码占用、削顶和量化误差。直方图来自当前链路。','The midrise converter reports actual payload code occupancy, clipping and quantization error. The histogram comes from the current link.'))
}

function rangeLabels(n) {
  return Array.from({length:n},(_,i)=>i)
}

function timingPage(ctx) {
  const {t,memo,link:{config:c}}=ctx
  const d=memo('frontend:timing',()=>timingDiagnostics(ctx.link))
  const indices=sampleRows(d.sampleCount,160,80)
  const lineOf=(label,data,color)=>curve(label,indices,indices.map(i=>data[i]),{color})
  return screen([
    metric(t('残余 RMS','Residual RMS'),fmt(d.rmsUi),'UI'),metric(t('峰峰值','Peak-to-peak'),fmt(d.peakUi),'UI'),
    metric(t('孔径阈值','Aperture threshold'),fmt(d.apertureUi),'UI'),metric(t('越界样本','Outside samples'),integer(d.summary.outside))
  ],[
    line(t('时钟恢复轨迹','Clock recovery trace'),t('载荷符号','Payload symbol'),'UI',[
      lineOf(t('注入误差','Injected error'),d.series.injected,0),lineOf(t('环路校正','Loop command'),d.series.command,1),lineOf(t('残余误差','Residual error'),d.series.residual,2)],{yRange:[-0.6,0.6]}),
    line(t('环路内部量','Loop internals'),t('载荷符号','Payload symbol'),t('归一化量','Normalized value'),[
      lineOf(t('频率状态','Frequency state'),d.series.frequency,3),lineOf(t('鉴相器','Detector'),d.series.detector,4)])
  ],table([t('诊断','Diagnostic'),t('值','Value')],[
    [t('时钟模式','Clock mode'),c.clock],[t('周跳指标','Turn excursions'),d.summary.excursions],[t('最长连续越界','Longest outside run'),d.summary.longest],[t('载荷样本','Payload samples'),d.sampleCount]
  ]),t('残余相位是采样命令、随机抖动、正弦抖动、漂移和手动相位的总和。±0.5 UI 仅是诊断孔径，不等同于位插入或删除。','Residual phase combines sampling command, random jitter, sinusoidal jitter, drift and manual phase. The ±0.5 UI aperture is diagnostic and does not prove a bit insertion or deletion.'))
}

function loopPage(ctx) {
  const {t,memo,link:{config:c}}=ctx
  const response=memo('frontend:loop',()=>loopTransfer(c.loop))
  const x=values(response.frequency)
  const crossover=response.tracking.findIndex(v=>v<1/Math.sqrt(2))
  const index=crossover<0?response.tracking.length-1:crossover
  return screen([
    metric(t('环路增益','Loop gain'),fmt(c.loop)),metric(t('跟踪拐点','Tracking corner'),fmt(response.frequency[index]),'cycle/UI'),
    metric(t('最低频残余','Low-frequency residual'),fmt(response.error[0])),metric(t('高频跟踪','High-frequency tracking'),fmt(response.tracking.at(-1)))
  ],[line(t('线性化 PI 环','Linearized PI loop'),t('归一化频率','Normalized frequency'),t('幅度','Magnitude'),[
    curve(t('跟踪','Tracking'),x,values(response.tracking),{color:0}),curve(t('残余','Residual'),x,values(response.error),{color:1})],{logY:true,floor:1e-6})],
  table([t('点','Point'),t('频率','Frequency'),t('跟踪','Tracking'),t('残余','Residual')],[0,index,response.frequency.length-1].map(i=>[i,fmt(response.frequency[i]),fmt(response.tracking[i]),fmt(response.error[i])])),
  t('小信号模型包含一 UI 延迟，不包含相位缠绕、限幅或判决错误。','The small-signal model includes one UI of delay and excludes phase wrapping, saturation and decision errors.'))
}

function spectrumPage(ctx) {
  const {t,memo,link:{config:c}}=ctx
  const size=c.count>=512?512:256
  const s=memo('frontend:spectrum',()=>jitterSpectrum(ctx.link,size))
  const x=values(s.frequency)
  function peakBin(data) {
    let index=null
    for (let i=1;i<data.length;i++) if (data[i]>(index===null?0:data[index])) index=i
    return index
  }
  const peak=peakBin(s.injected),residual=peakBin(s.residual)
  const atPeak=i=>i===null?'—':fmt(s.frequency[i])
  return screen([
    metric(t('窗长','Window'),size,'UI'),metric(t('平均段数','Segments'),s.segments),
    metric(t('主峰频率','Peak frequency'),atPeak(peak),'cycle/UI'),metric(t('主峰 PSD','Peak PSD'),peak===null?'—':fmt(s.injected[peak]),'UI²/(cycle/UI)')
  ],[line(t('抖动功率谱','Jitter spectrum'),t('归一化频率','Normalized frequency'),t('功率谱密度','Power spectral density'),[
    curve(t('注入','Injected'),x,values(s.injected),{color:0}),curve(t('残余','Residual'),x,values(s.residual),{color:1})],{logY:true,floor:1e-14})],
  table([t('来源','Source'),t('峰值频率','Peak frequency'),t('总谱功率','Integrated spectral power')],[
    [t('注入','Injected'),atPeak(peak),fmt(values(s.injected).reduce((a,b)=>a+b,0)/size)],
    [t('残余','Residual'),atPeak(residual),fmt(values(s.residual).reduce((a,b)=>a+b,0)/size)]
  ]),t('频谱使用重叠 Hann 窗 Welch 估计。归一化频率单位为每 UI 周期数。','The spectrum uses an overlapping Hann-window Welch estimate. Normalized frequency is cycles per UI.'))
}

function scanPage(ctx) {
  const {t,memo,options:o}=ctx
  const additionalErrors=Number.isSafeInteger(o.additionalErrors)&&o.additionalErrors>=0?o.additionalErrors:0
  const amplitudeSteps=Number.isSafeInteger(o.amplitudeSteps)&&o.amplitudeSteps>=5&&o.amplitudeSteps<=31?o.amplitudeSteps:11
  const result=memo('frontend:scan:'+additionalErrors+':'+amplitudeSteps,()=>jitterTolerance(ctx.link,{frequencySteps:9,amplitudeSteps,additionalErrors}))
  const x=values(result.frequenciesMilliUi),y=values(result.amplitudesUi),z=result.bitErrors.map(values)
  const worst=result.toleranceUi.reduce((best,v,i)=>v<result.toleranceUi[best]?i:best,0)
  return screen([
    metric(t('最低容限','Minimum tolerance'),fmt(result.toleranceUi[worst]),'UI'),metric(t('对应频率','At frequency'),fmt(x[worst]),'cycles / 1000 UI'),
    metric(t('附加错误预算','Additional error budget'),additionalErrors,'bit'),metric(t('扫描点','Scan points'),integer(x.length*y.length))
  ],[
    grid(t('抖动错误扫描','Jitter error sweep'),t('正弦频率','SJ frequency'),t('正弦幅度','SJ amplitude'),x,y,z,{domain:[0,Math.max(1,...z.flat())]}),
    line(t('抖动容限','Jitter tolerance'),t('正弦频率 · cycles / 1000 UI','SJ frequency · cycles / 1000 UI'),t('最大通过幅度','Maximum passing amplitude'),[
      curve(t('计算容限','Computed tolerance'),x,values(result.toleranceUi),{points:true,color:0})],{yRange:[0,y.at(-1)]})
  ],table([t('频率','Frequency'),t('零 SJ 错误','Zero-SJ errors'),t('容限','Tolerance'),t('扫描上限','Scan ceiling')],x.map((f,i)=>[fmt(f),result.baselineBitErrors[i],fmt(result.toleranceUi[i]),result.limited[i]?t('是','Yes'):t('否','No')])),
  t('每个点在冻结的模拟波形和 DFE 抽头上重新运行采样时钟。跟踪模式执行现有非线性 PI 环。通过条件是错误数不超过该频率的零 SJ 基线加附加错误预算。该教学判据仅适用于本实验。','Each point reruns the sampling clock on the frozen simulated waveform with frozen DFE taps. Tracking mode executes the existing nonlinear PI loop. A point passes when errors do not exceed that frequency’s zero-SJ baseline plus the additional-error budget. This teaching criterion is not a standards-compliance limit.'),
  [field('additionalErrors',t('附加错误预算','Additional error budget'),additionalErrors,0,128,1,'bit'),field('amplitudeSteps',t('幅度步数','Amplitude steps'),amplitudeSteps,5,31,2)])
}

export function frontend(ctx) {
  linkContext(ctx)
  if (ctx.id==='tx') return txPage(ctx)
  if (ctx.id==='ctle') return ctlePage(ctx)
  if (ctx.id==='noise') return noisePage(ctx)
  if (ctx.id==='adc') return adcPage(ctx)
  if (ctx.id==='timing') return timingPage(ctx)
  if (ctx.id==='loop') return loopPage(ctx)
  if (ctx.id==='spectrum') return spectrumPage(ctx)
  if (ctx.id==='scan') return scanPage(ctx)
  throw RangeError('Front-end instrument')
}
