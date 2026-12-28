import { fmt,probability,percent,integer,metric,table,curve,line,grid,field,screen,barPlot,sampleRows } from './charts.mjs'
import { range,total } from '../src/math.mjs'
import { receiveSequence,calibrationSplit } from '../src/sequence.mjs'
import { errorTimeline } from '../src/analysis.mjs'
import { transmitCoded,burstTest,overlayErrors } from '../src/coded.mjs'
import { LEVELS } from '../src/feedback.mjs'

function decoding(ctx) {
  const {id,memo,link,options:o,t}=ctx
  const {config:c,rx,network}=link
  const m=metric
  const word=t('码字','Word'),corrupt=t('受损符号','Damaged symbols'),residual=t('残留位错','Residual bit errors')
  if (id==='interleave') {
    const length=o.length??320,offset=o.offset??1000
    const wire=burstTest(c.seed,length,offset)
    const observed=memo('overlay',()=>overlayErrors(c.seed,rx.dfe.bits))
    const depth=t('交织深度','Depth')
    const graph=(title,rows)=>barPlot(title,word,corrupt,rows[0].rows.map(r=>String(r.word+1)),
      rows.map(r=>[depth+' '+r.depth,r.rows.map(x=>x.preSymbols)]))
    const r=wire.find(item=>item.depth===c.depth)
    return screen([m(depth,c.depth),m(t('注入错误','Injected bits'),r.inputErrors,'bit'),
      m(t('恢复码字','Recovered'),r.recovered,'/ 8'),m(residual,r.residual)],
      [graph(t('连续注错','Burst'),wire),graph(t('载荷错误掩码','Payload mask'),observed)],
      table([depth,t('最高损伤','Peak damage'),t('失败','Failed'),t('误纠','Miscorrected'),residual],
        wire.map(a=>[a.depth,Math.max(...a.rows.map(x=>x.preSymbols)),a.failures,a.miscorrections,a.residual])),
      t('表格记录连续注错结果。第二张图将当前未编码载荷的错误位置映射到 8 个码字，剩余位置无错误。每个码字最多保证纠正 15 个符号。','The table covers the burst. The second plot maps the uncoded payload error mask into eight words and leaves the remainder clean. Guaranteed correction covers up to 15 symbols per word.'),
      [field('length',t('连续位数','Burst bits'),length,0,2048,1),field('offset',t('起始位','Start bit'),offset,0,40960,1)])
  }
  const z=memo('coded',()=>transmitCoded(c,network))
  const first=z.rows.find(r=>r.preSymbols>0)?.word??0
  const j=o.word??first
  const row=z.rows[j]
  const status=r=>r.outcome==='correct'?r.status==='clean'?t('无错误','Clean'):t('已恢复','Recovered'):
    r.outcome==='miscorrection'?t('误纠','Miscorrected'):t('检测失败词','Flagged')
  return screen([m('Pre-FEC BER',probability(z.preBer)),m('Post-FEC BER',probability(z.postBer)),
    m(t('恢复码字','Recovered'),z.recovered,'/ '+z.words),m(residual,z.residual,'/ '+integer(z.payload))],
    [barPlot(t('码字损伤','Per word'),word,corrupt,z.rows.map(r=>String(r.word+1)),
      [[t('接收','Received'),z.rows.map(r=>r.preSymbols)],[t('已更正','Corrections'),z.rows.map(r=>r.corrected)]]),
     line(t('综合式','Syndromes'),t('根指数','Root index'),'GF(1024)',[
       curve(t('解码前','Before'),range(30),row.before,{points:true}),
       curve(t('解码后','After'),range(30),row.after,{points:true})])],
    table([word,corrupt,t('定位次数','Locator degree'),t('更正数','Corrections'),residual,t('核对','Verified')],z.rows.map(r=>[r.word+1,r.preSymbols,r.degree,r.corrected,r.residual,status(r)])),
    t('独立编码帧含 43,520 个线上比特，替代当前测试码型。失败词保留接收信息位。以原始信息逐位核对误纠。','A 43,520-bit encoded frame replaces the test pattern. Failed words retain the received data. Miscorrections are checked against known messages.'),
    [field('word',t('综合式码字索引','Syndrome word index'),j,0,7,1)])
}

export function detection(ctx) {
  const {id,t,memo,link,options:o}=ctx
  const {config:c,data,rx,clock}=link
  const m=metric,bit=t('错误位','Bit errors')
  const pos=t('符号序号','Symbol')
  if (id==='coding'||id==='interleave') return decoding(ctx)
  if (id==='confusion') {
    const d=rx.dfe
    const high=total(d.bits.filter((_,i)=>!(i%2)))
    const errors=d.confusion.map((r,i)=>total(r)-r[i])
    const cross=total(d.confusion.map((r,i)=>r.reduce((s,x,j)=>s+(Math.abs(i-j)>1?x:0),0)))
    const chart=(key,z)=>grid(key,'TX','RX',LEVELS,LEVELS,z,{discrete:true,xRange:[-4,4],yRange:[-4,4]})
    return screen([m(t('相邻错误','Adjacent'),d.wrong-cross),m(t('跨级错误','Multi-level'),cross),m('Gray · MSB',high),m('Gray · LSB',d.bitErrors-high)],
      [chart(t('错误','Errors'),d.confusion.map((row,i)=>row.map((v,j)=>i===j?0:v))),chart(t('全部','All'),d.confusion)],
      table(['TX / RX','−3','−1','+1','+3',t('总错','Wrong')],d.confusion.map((row,i)=>[LEVELS[i],...row,errors[i]])),
      t('图中横轴为发送电平，纵轴为接收电平。表格每行固定发送电平。跨级判错也可能只改变一个 Gray 位。','Columns in the plot and rows in the table correspond to transmitted levels. Multi-level errors can flip just one Gray bit.'))
  }
  if (id==='bursts') {
    const d=rx.dfe,g=rx.genie
    const name=t('最长突发','Longest run')
    const counts=receiver=>{
      const bins=new Uint32Array(12)
      receiver.bursts.forEach(b=>bins[Math.min(b.length-1,11)]++)
      return bins
    }
    const labels=Array.from(range(12,1),v=>v===12?'12+':String(v))
    const rows=d.bursts.slice().sort((a,b)=>b.length-a.length)
    const reference=t('正确历史','Oracle')
    const x=range(c.count)
    return screen([m(t('突发次数','Runs'),integer(rows.length)),m(name,d.longest,'UI'),m('DFE',d.bitErrors,'bit'),m(reference,g.bitErrors,'bit')],
      [line(t('累计错误','Cumulative'),pos,bit,[curve('DFE',x,errorTimeline(d.bits)),curve(reference,x,errorTimeline(g.bits))]),
       barPlot(t('长度分布','Run lengths'),t('连续符号数','Run length'),t('次数','Runs'),labels,[['DFE',counts(d)],[reference,counts(g)]])],
      table([t('开始','Start'),t('结束','End'),t('长度','Length'),bit],
        rows.slice(0,64).map(r=>[r.start,r.start+r.length-1,r.length,total(d.bits.slice(r.start*2,(r.start+r.length)*2))])),
      t('连续错判的符号归为一次突发，表中最多显示最长的 64 次。正确历史分支不受上一拍判错影响。','Consecutive wrong symbols form a run. The table shows up to 64 longest runs. Oracle feedback discards preceding decision errors.'))
  }
  const r=memo('sequence',()=>receiveSequence(c,data,clock))
  const {ml,soft}=r
  if (id==='calibration') {
    const split=memo('calibration-split',()=>calibrationSplit(r,rx.expected))
    const bins=soft.bins.map((b,i)=>({...b,i})).filter(b=>b.n)
    return screen([m(t('前段选定倍率','Fit scale'),fmt(split.scale)),m(t('后段原始 GMI','Test GMI'),fmt(split.baseline,5),'bit/UI'),m(t('后段校准 GMI','Scaled test GMI'),fmt(split.calibrated,5),'bit/UI'),m(t('全帧 Brier','Frame Brier'),fmt(soft.brier,5))],
      [line(t('置信校准','Reliability'),'|LLR|',t('错误概率','Error probability'),[
        curve(t('预测','Expected'),bins.map(b=>b.i),bins.map(b=>b.predicted/b.n),{points:true}),
        curve(t('观测','Observed'),bins.map(b=>b.i),bins.map(b=>b.wrong/b.n),{points:true})],{logY:true,floor:1/(4*c.count)}),
       line(t('信息率','Information'),t('缩放','Scale'),'bit/UI',[
         curve(t('前段选倍率','Fit'),r.scales,split.fitGmi),curve(t('后段复核','Holdout'),r.scales,split.testGmi)],{marker:split.scale})],
      table(['|LLR|',t('样本','Samples'),bit,t('预测','Predicted'),t('观测','Observed')],bins.map(b=>[b.i===15?'15+':b.i,b.n,b.wrong,probability(b.predicted/b.n),probability(b.wrong/b.n)])),
      t(`前 ${split.fitEnd} 个符号单独解码并选定倍率，留出 ${split.guard} 个符号抵消前馈均衡器前视，再用后 ${c.count-split.split} 个符号复核。两段共享信道，经验 GMI 按均匀双比特输入解释。可靠性分箱使用全帧原始 LLR，极小概率截到半个计数。`,
        `Fit on ${split.fitEnd} separately decoded symbols. Skip ${split.guard} for FFE lookahead. Test on ${c.count-split.split} symbols on the same channel. Empirical GMI assumes uniform dibits. Bins use raw full-frame LLRs with a half-count display floor.`))
  }
  const first=rx.dfe.bursts[0]?.start??Math.floor(c.count/2)
  const at=o.symbol??first
  const indices=sampleRows(c.count,48,at)
  const option=[field('symbol',pos,at,0,c.count-1,1)]
  const detail=table(['UI','TX','DFE','ML','MAP','LLR 1','LLR 0'],sampleRows(c.count,12,at).map(j=>
    [j,rx.expected[j],rx.dfe.decisions[j],ml.decisions[j],soft.decisions[j],fmt(soft.llr[2*j]),fmt(soft.llr[2*j+1])]))
  if (id==='sequence') {
    const seriesOf=(label,a)=>curve(label,indices,indices.map(j=>a[j]),{step:true})
    return screen([m(t('状态','States'),r.trellis.states),m('DFE',rx.dfe.bitErrors,'bit'),m('Viterbi',ml.bitErrors,'bit'),m('BCJR',soft.bitErrors,'bit')],
      [line(t('判决','Decisions'),pos,t('电平','Level'),[seriesOf('TX',rx.expected),seriesOf('DFE',rx.dfe.decisions),seriesOf('ML',ml.decisions)],{marker:at}),
       line(t('幸存路径','Survivor'),pos,t('状态','State'),[seriesOf('Viterbi',ml.path)],{marker:at}),
       line(t('路径差','Metric gap'),pos,'Δ SSE',[curve('Δ',indices,indices.map(j=>ml.gap[j]))],{marker:at})],detail,
      t('Viterbi 使用完整回溯。BCJR 输出逐位最大后验判决。两者使用 QR 拟合的二阶目标和白噪声近似。','Viterbi uses full traceback. BCJR decides each bit from its posterior. Both use a QR-fitted target with memory two and a white-noise approximation.'),option)
  }
  if (id==='posteriors') {
    const curves=LEVELS.map((v,i)=>curve('P('+v+')',indices,indices.map(j=>soft.posterior[4*j+i])))
    return screen([m('TX',rx.expected[at]),m('MAP',soft.decisions[at]),m('LLR · MSB',fmt(soft.llr[2*at],2)),m('LLR · LSB',fmt(soft.llr[2*at+1],2))],
      [line(t('后验概率','Posterior'),pos,t('概率','Probability'),curves,{marker:at,yRange:[0,1]}),
       line(t('位置信度','Bit evidence'),pos,'LLR',[0,1].map(i=>curve(i?'LSB':'MSB',indices,indices.map(j=>soft.llr[2*j+i]))),{marker:at})],
      detail,t('正对数似然比支持 0，负值支持 1。每个符号的四个概率加和为一。','Positive LLR favors zero. Negative LLR favors one. Four posterior probabilities sum to one at each symbol.'),option)
  }
  throw RangeError('Detection instrument')
}
