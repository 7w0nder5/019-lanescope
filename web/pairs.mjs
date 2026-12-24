import { fmt,integer,metric,table,screen,barPlot,select } from './charts.mjs'

export function pairPage(t,record,options={}) {
  const a=options.formatA??record.selected,b=options.formatB??14
  const r=record.rows.find(row=>row.a===a&&row.b===b)
  if (!r) throw RangeError('Unknown fractional format')
  const labels=[t('都未限幅','Neither'),t('仅 A','A only'),t('仅 B','B only'),t('均限幅','Both')]
  const axis=t('系数限幅','Clipped taps')
  const delta=bin=>bin.a-bin.b
  const rate=(n,frames)=>frames?fmt(n/(frames*record.bits),8):'—'
  const rows=r.bins.map((bin,k)=>[labels[k],integer(bin.frames),integer(bin.a),integer(bin.b),
    integer(delta(bin)),rate(delta(bin),bin.frames)])
  const choice=(key,letter,value)=>select(key,letter+t(' 小数位',' fraction bits'),value,record.formats)
  const interval='['+fmt(r.lo,8)+', '+fmt(r.hi,8)+']'
  const direction=t('负值表示 A 少错。','Negative values favor A.')
  const scope=t('留出集按通道配对，合并同一通道两帧。逐项 95% 区间','Two payloads per held-out channel. Pointwise 95% interval')
  const note=t('按帧统计系数限幅。空组没有误码率，分组只描述误差来源，不能单独证明因果。切换组合属于事后探索。',
    'Clipping groups count frames. Empty groups have no BER. This exploratory breakdown describes where the difference occurs, without isolating a causal effect.')
  return screen([
    metric(t('留出通道','Held-out channels'),integer(r.channels)),
    metric(t('错误位 A − B','Bit errors A − B'),integer(r.difference)),
    metric('Δ BER',fmt(r.delta,8)),
    metric(t('A 少错的通道','A wins'),integer(r.better))],
    [barPlot(t('误码差来自哪里','Error attribution'),axis,'A − B / bit',labels,[['A − B',r.bins.map(delta)]],
       {valueLabels:r.bins.map(bin=>bin.frames?(delta(bin)>0?'+':'')+integer(delta(bin)):'—')}),
     barPlot(t('帧数','Frame counts'),axis,t('帧','Frames'),labels,[[t('帧数','Frames'),r.bins.map(c=>c.frames)]]),
     barPlot(t('两种格式的错误位','Bit errors'),axis,'bit',labels,[['A',r.bins.map(c=>c.a)],['B',r.bins.map(c=>c.b)]]),
     barPlot(t('逐通道胜负','Channel outcomes'),t('较少错误','Fewer errors'),t('通道数','Channels'),
       ['A',t('平局','Tie'),'B'],[[t('通道数','Channels'),[r.better,r.ties,r.worse]]])],
    table([axis,t('帧数','Frames'),'A / bit','B / bit','A − B / bit','Δ BER'],rows),
    [direction,scope,interval,note].join(' '),
    [choice('formatA','A',a),choice('formatB','B',b)],
    {archive:{path:'validation/precision/precision.csv.gz',csvSha256:record.sha256,
      split:'holdout',bitsPerFrame:record.bits,contrast:r}})
}
