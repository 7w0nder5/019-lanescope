import { fmt,probability,percent,integer,metric,table,curve,line,screen,barPlot,field,select } from './charts.mjs'
import { range,series } from '../src/math.mjs'
import { BITS,CHANNELS,CELLS,PATHS,draw,trial } from '../validation/paired/experiment.mjs'
import { contrast } from './contrast.mjs'
import { tiedPaths } from './tie.mjs'
import { precision } from './precision.mjs'
import { pairPage } from './pairs.mjs'
import { transferPage } from './transfer.mjs'

function pairedPage(t,r) {
  const m=metric,paths=r.paths
  const labels=['ADC','FFE','DFE','REF','NLMS','RLS','ML','MAP','Q8']
  const x=r.lossBins.map(b=>b.low)
  const delta=paths.map(k=>r.receivers[k].pairedVsDfe.meanDelta)
  const graph=(key,indices)=>line(key,t('插损分组下限 · dB','Loss bin lower edge · dB'),'BER',
    indices.map(i=>curve(labels[i],x,r.lossBins.map(b=>b.ber[i]),{points:true})),{logY:true,floor:1e-8})
  const interval=x=>'['+fmt(x[0],6)+', '+fmt(x[1],6)+']'
  return screen([m(t('物理通道','Channels'),integer(r.channels)),m(t('传输次数','Frames'),integer(r.transmissions)),
    m(t('接收路径','Paths'),paths.length),m(t('每路径比特','Bits per path'),fmt(r.bitsPerReceiver/1e9,4),'Gbit')],
    [graph(t('按插损','By loss'),[0,1,2,6,7]),graph(t('自适应','Adaptation'),[2,4,5,8]),
     barPlot(t('配对差','Paired difference'),t('接收机','Receiver'),'Δ BER',labels,[['Δ BER',delta]])],
    table([t('路径','Path'),'BER','Δ BER',t('差值 95% 区间','95% interval for Δ'),t('改善','Better'),t('相同','Tie'),t('变差','Worse')],paths.map((k,i)=>{
      const {ber,pairedVsDfe:v}=r.receivers[k]
      return [labels[i],fmt(ber,6),fmt(v.meanDelta,6),interval(v.confidence95),integer(v.better),integer(v.ties),integer(v.worse)]
    })),t('每条通道先平均两个载荷，再与 DFE 配对相减。差值为负表示误码减少。128 个条件等权，区间用分层标准误计算。REF 为已知历史。',
      'Average both payloads per channel, then subtract DFE. Negative values indicate fewer errors. Intervals use stratified standard errors across 128 equally weighted cells. REF uses known history.'))
}

function endurancePage(t,data) {
  const {main:a,control:b}=data
  const m=metric
  const labels=[t('主测','Main'),t('复测','Control')]
  const records=[a,b]
  const rates=records.map((r,k)=>curve(labels[k],range(r.minuteRecords,1),
    series(r.minuteRecords,i=>(r.minuteCounts[i]-(r.minuteCounts[i-1]??0))/60000)))
  const x=range(10,0,0.1)
  const bin=(r,key)=>r.bins.map(row=>row[r.columns.indexOf(key)]/row[0])
  const chart=key=>records.map((r,i)=>curve(labels[i],x,bin(r,key),{points:true}))
  const tap=t('后游标分箱下限','Postcursor bin lower edge')
  return screen([m(t('主测时长','Main duration'),fmt(a.elapsed/3600,4),'h'),m(t('模型数','Models'),fmt(a.sums.count/1e9,4),'×10⁹'),
    m(t('分钟记录','Minutes'),a.minuteRecords),m(t('理想反馈误放','Oracle false pass'),percent(a.sums.optimistic/a.sums.count,3))],
    [line(t('吞吐率','Throughput'),t('各自运行分钟','Elapsed minute'),t('千组 / s','k models/s'),rates),
     line(t('误放比例','False pass'),tap,t('比例','Fraction'),chart('optimistic')),
     line(t('平均突发','Mean burst'),tap,'UI',chart('burst'))],
    table([t('项目','Measure'),...labels],[
      [t('模型总数','Models'),...records.map(r=>integer(r.sums.count))],
      [t('理想反馈误放','False passes'),...records.map(r=>integer(r.sums.optimistic))],
      [t('实际用时','Wall time')+' / s',...records.map(r=>fmt(r.elapsed))],
      ['CPU / h',...records.map(r=>fmt(r.cpu/3600))],
      [t('完整分钟','Full minutes'),...records.map(r=>r.minuteRecords)],
      [t('见证复算','Witness checks'),...records.map(r=>integer(r.calls))],
      [t('最大稳态残差','Max residual'),...records.map(r=>probability(r.diagnostics.residual))],
      [t('复算最大 BER 差','Max BER delta'),...records.map(r=>probability(r.discrepancies.ber))]
    ]),t('两次运行的种子区间互不重叠，运行时间有交叠。误放比例以所有模型为分母。每组是七状态模型求解，不能换算成传输比特数。',
    'Seed ranges are disjoint. The runs overlap in wall time. False passes use all models as denominator. A seven-state solve is a model evaluation, not a bit transmission.'))
}

export function validation(ctx) {
  const {id,t,evidence:e}=ctx
  const m=metric
  if (id==='study') return pairedPage(t,e.paired)
  if (id==='transfer') return transferPage(ctx,e.transfer)
  if (id==='tie') return tiedPaths(t,e.exact,ctx.options)
  if (id==='precision') return precision(t,e.precision,ctx.options)
  if (id==='pairs') return pairPage(t,e.pairs,ctx.options)
  if (id==='contrast') return contrast(t,e.paired,ctx.options)
  if (id==='replay') {
    const {channel=27,replica=0}=ctx.options
    const config=draw(channel,replica)
    const rows=[0,1].map(j=>trial(channel,j).split(',').map(Number))
    const cell=channel%CELLS
    const labels=['ADC','FFE','DFE','REF','NLMS','RLS','ML','MAP','Q8']
    const counts=rows.map(row=>row.slice(5,5+PATHS.length))
    const group=e.paired.stratumMeans[cell]
    const mean=counts[0].map((v,k)=>(v+counts[1][k])/(2*BITS))
    const receiver=t('接收机','Receiver')
    const lead=t('载荷','Payload')
    return screen([m(t('分层编号','Stratum'),cell),m(t('载荷种子','Seed'),config.seed),
      m(t('走线长度','Length'),config.length,'mm'),m(t('符号率','Baud'),config.rate,'GBd')],
      [barPlot(t('配对错误位','Paired counts'),receiver,t('错误位','Errors'),labels,counts.map((v,j)=>[lead+' '+j,v])),
       barPlot(t('分层对比','Context'),receiver,'BER',labels,[[t('当前通道','This channel'),mean],[t('同层均值','Stratum'),group]])],
      table([receiver,lead+' 0',lead+' 1',t('该通道 BER','Channel BER'),t('同层 BER','Stratum BER')],
        labels.map((k,j)=>[k,counts[0][j],counts[1][j],probability(mean[j]),probability(group[j])])),
      t('两组载荷各 4,096 位。分层由速率、线长、CTLE、ADC 位数和抖动决定。应用设置会断开外部网络，切入所选载荷。REF 使用正确历史。导出链路文件前请先应用设置。',
        'Each payload contains 4,096 bits. Strata group rate, length, CTLE, ADC bits and jitter. Apply the desired payload before exporting link files. This disconnects imported networks. REF uses the known history.'),
      [field('channel',t('通道编号','Channel ID'),channel,0,CHANNELS-1,1),select('replica',t('打开载荷','Payload to open'),replica,[0,1])],
      {apply:config,study:{channel,replica}})
  }
  if (id==='cosim') {
    const {cases:rows,totals:a,mismatches}=e.cosim
    const x=range(rows.length,1)
    const axis=t('链路编号','Link index')
    const float=t('浮点','Float')
    const plot=(key,name,scale)=>curve(name,x,rows.map(r=>r[key]/scale(r)),{points:true})
    const bits=r=>2*r.payload
    return screen([m(t('链路','Links'),rows.length),m(t('时钟周期','Cycles'),integer(a.cycles)),
      m(t('载荷符号','Payload symbols'),integer(a.payload)),m(t('RTL 差异','RTL mismatches'),mismatches)],
      [line(t('量化影响','Quantization'),axis,'BER',[plot('float',float,bits),plot('rtl','RTL',bits)]),
       line(t('判决变化','Decision changes'),axis,t('符号占比','Fraction of symbols'),[
         plot('tapDifferences',t('浮点与定点不同','Float vs fixed'),r=>r.payload)]),
       line(t('反压','Backpressure'),axis,t('周期数','Cycles'),[
         plot('stalls',t('暂停','Stalls'),()=>1)])],
      table(['#',t('链路','Link'),'IL / dB',t('载荷位','Payload bits'),float,'Q8','RTL',t('判决变化','Changed decisions'),t('反压周期','Stalls')],
        rows.map((r,i)=>[i+1,r.name,fmt(r.lossDb),2*r.payload,r.float,r.fixed,r.rtl,r.tapDifferences,r.stalls])),
      t('表中三列为错误位数。浮点和定点均用 4 个前馈、2 个反馈抽头。Python 独立量化后送入 Icarus，逐符号核对 Q8 数值和 Gray 判决。最后 17 条来自公开通道文件。','Error counts use four forward and two feedback taps. Python separately quantizes the inputs for Icarus. Q8 values and Gray decisions are compared per payload symbol. The last 17 links use published channel files.'))
  }
  if (id==='endurance') return endurancePage(t,e.audit)
  if (id==='field') {
    const rows=e.replays.paths
    const bit=t('错误位','Bit errors')
    const names=rows.map((_,i)=>i===0?'TE':String(i))
    const paths=[['FFE','linear'],['DFE','dfe'],['ML','viterbi'],['MAP','bcjr'],['Q8','fixed']]
    const x=rows.map((_,i)=>i)
    const z=e.measurements
    return screen([m(t('路径数','Paths'),rows.length),m('S4P',z.board.files+z.cable.files),
      m(t('混模复数值','Mixed-mode values'),fmt(z.complexValues/1e6),'×10⁶'),m(t('报告最大差','Max IL delta'),fmt(z.maxReportDeltaDb,5),'dB')],
      [line(t('均衡回放','Equalized'),t('通道编号','Path'),bit,paths.map(([k,v])=>curve(k,x,rows.map(r=>r[v]),{points:true})),{ticks:names}),
       barPlot(t('直接判决','Raw'),t('通道编号','Path'),bit,names,[['ADC',rows.map(r=>r.adc)]])],
      table([t('通道','Channel'),'IL / dB','ADC','FFE','DFE','ML','MAP','Q8'],rows.map(r=>
        [r.file,fmt(r.lossDb),r.adc,r.linear,r.dfe,r.viterbi,r.bcjr,r.fixed])),
      t('仅通道参数来自测量。每条路径仿真 8,192 个载荷比特。表中插损取实际奈奎斯特频率，报告差值另按 26.56 GHz 原始频点核对。','Only channel parameters are measured. Each path carries 8,192 simulated bits. Table loss is at actual Nyquist. The report comparison uses the original 26.56 GHz point.'))
  }
  if (id==='circuit') {
    const a=e.circuit.results
    const b=e.fixture
    const test=a.inverseDftBenchmark
    const err=t('最大复数差','Max complex error')
    const refs=['RLGC','SPICE','Cascade','De-embed']
    const values=[a.pythonMaximumComplexError,a.ngspiceMaximumComplexError,b.jsToScikitRfCascadeMaximumComplexError,b.jsToScikitRfDeembedMaximumComplexError]
    return screen([m('ngspice',a.ngspiceCells,t('段','cells')),m(t('夹具频点','Fixture points'),b.frequencyPoints),
      m(t('重复测量','Repeats'),b.repeatMeasurements),m(t('拟合求值','Fit calls'),a.fitEvaluations)],
      [barPlot(t('数值差异','Residuals'),t('参考路径','Reference'),err,refs,[[err,values]],{logY:true,floor:1e-17}),
       line(t('逆变换耗时','Inverse DFT'),t('单边频点','One-sided bins'),'ms',[curve('DFT',test.map(r=>r.oneSidedPoints),test.map(r=>r.elapsedMs),{points:true})])],
      table([t('路径','Path'),t('工具','Tool'),err],refs.map((key,i)=>[key,[e.circuit.tools.python,e.circuit.tools.ngspice,'scikit-rf','scikit-rf'][i],probability(values[i])])),
      t('ngspice 使用离散电路逼近分布参数线。逆变换耗时记录自本次验证环境，设备不同会改变性能。','ngspice approximates a distributed line with discrete cells. Transform timings were measured on the validation machine.'))
  }
  if (id==='formal') {
    const h=e.hardware,f=e.fec
    const labels=['Cycles','Accept','Retire','Stall','Sat.','Reset']
    const counts=[h.cycles,h.accepted,h.consumed,h.stalled,h.saturations,h.resets]
    const pass=x=>x?t('通过','Pass'):t('失败','Fail')
    return screen([m(t('时钟周期','Cycles'),integer(h.cycles)),m(t('RTL 差异','RTL differences'),h.rtlMismatch),
      m(t('反压周期','Stalls'),h.stalled),m(t('饱和事件','Saturations'),h.saturations)],
      [barPlot(t('周期统计','Cycle counts'),t('事件','Event'),t('次数','Count'),labels,[['N',counts]],{logY:true,floor:1})],
      table([t('核验','Check'),t('方法','Method'),t('结果','Result')],[
        ['JS / Python',h.python,integer(h.pythonMismatch)],['RTL / JS',h.iverilog,integer(h.rtlMismatch)],
        [t('有界性质','Bounded properties'),h.proof.engine+' · '+h.proof.bound,pass(h.proof.boundedPassed)],
        [t('时序归纳','Induction'),h.proof.engine,pass(h.proof.temporalInduction)],
        [t('综合','Synthesis'),h.synthesis.engine,pass(h.synthesis.passed)],
        ['RS(544,514)',t('独立参考差异','Independent mismatches'),f.independentReference.mismatchTotal]]),
      t('接收数与消费数差三拍。复位清除两个待处理输出，末尾还有一个待消费。形式证明只覆盖 RTL 中声明的性质。','Two pending outputs were cleared on reset and one remained at termination. The proof covers only the properties asserted in RTL.'))
  }
  if (id==='audit') {
    const a=e.dsp,r=e.measurements
    const values=Object.entries(a.maxAbsolute)
    const errors=a.bitErrors
    const headers=[t('物理量','Quantity'),t('对照点','Comparisons'),t('最大绝对差','Max absolute delta')]
    return screen([m(t('独立链路','DSP cases'),a.cases),m(t('波形采样','Wave samples'),fmt(a.count.wave/1e6),'×10⁶'),
      m(t('判决差异','Decision delta'),a.maxAbsolute.decisions),m(t('混模频点','Mixed-mode rows'),integer(r.frequencies))],
      [line(t('复算载荷','Replayed payloads'),t('样本序号','Case'),t('错误位','Bit errors'),[curve('DFE',range(errors.length),errors,{points:true})])],
      table(headers,[...values.map(([k,v])=>[k,integer(a.count[k]),probability(v)]),
        ['S4P / mixed',integer(r.complexValues),probability(Math.max(r.board.maxComplexError,r.cable.maxComplexError))],
        ...(e.reference?[['DFE / SciPy',integer(e.reference.sweep.rows),probability(e.reference.sweep.maxAbsolute.ber)]]:[]),
        ...(e.population?[[t('独立重建 · 不同记录','Independent replay · different rows'),integer(e.population.frames),e.population.differentRows],
          [t('独立重建 · 不同字段','Independent replay · different fields'),integer(e.population.fields),e.population.mismatches]]:[])]),
      t('64 条 DSP 对照共享发送符号、噪声和定时激励。独立复算从通道编号重建九条路径。唯一差异出现在 50895 / 0，两条 Viterbi 最优路径严格等距，详见「等距路径」。','The 64 DSP cases share excitation. An independent replay rebuilt nine paths from channel IDs. The sole discrepancy at 50895 / 0 comes from two equally optimal Viterbi paths. See Tied paths.'))
  }
  throw RangeError('Evidence instrument')
}
