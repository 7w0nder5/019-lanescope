import { groupedContrast } from '../src/strata.mjs'
import { fmt,integer,metric,table,select,screen,barPlot } from './charts.mjs'

export function contrast(t,study,options) {
  const {total:a,cells}=groupedContrast(study,options)
  const names=['10.3125','20','26.5625','53.125'].map(x=>x+' GBd')
  const lengths=['60–159','160–259','260–359','360–459']
  const values=fn=>names.map((rate,k)=>[rate,lengths.map((_,j)=>fn(cells[j*4+k]))])
  const axis=t('走线长度 · mm','Length · mm')
  const filter=(key,label,lo,hi)=>select(key,label,options[key]??-1,[[-1,t('全部','All')],[0,lo],[1,hi]])
  const note=t('按通道合并两次载荷，差值为 DFE 减 FFE。负值代表反馈减少错误。每个点的区间单独计算，分组用于探索。两种结构分别训练。',
    'Both payloads are paired by channel. Negative DFE minus FFE means fewer errors with feedback. Intervals are pointwise and exploratory. Each layout is trained separately.')
  return screen([metric(t('通道数','Channels'),integer(a.channels)),
    metric(t('净减少位数之和','Total bits saved'),integer(a.saved)),metric(t('净增加位数之和','Total bits added'),integer(a.added)),
    metric('Δ BER',fmt(a.delta,7))],
    [barPlot(t('反馈差值','BER change'),axis,'Δ BER',lengths,values(r=>r.delta)),
     barPlot(t('减少错误','Errors saved'),axis,t('每通道位数','Bits / channel'),lengths,values(r=>r.saved/r.channels)),
     barPlot(t('增加错误','Errors added'),axis,t('每通道位数','Bits / channel'),lengths,values(r=>r.added/r.channels))],
    table(['GBd','mm','Δ BER',t('差值 95% 区间','95% interval'),t('更好','Better'),t('持平','Tied'),t('更差','Worse')],
      [a,...cells].map((row,j)=>[j?names[(j-1)%4].split(' ')[0]:t('总计','All'),j?lengths[(j-1)>>2]:'—',
        fmt(row.delta,7),'['+fmt(row.lo,7)+', '+fmt(row.hi,7)+']',integer(row.better),integer(row.ties),integer(row.worse)])),note,
    [filter('ctleBand','CTLE','0–5 dB','7–12 dB'),filter('adcBand','ADC','5 bit','8 bit'),
      filter('rjBand','RJ','0.003–0.022 UI','0.025–0.065 UI')])
}
