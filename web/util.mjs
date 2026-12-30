import { fmt } from './charts.mjs'
export const escape=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
export const $=selector=>document.querySelector(selector)
export const $$=selector=>[...document.querySelectorAll(selector)]
export function cell(x) {
  return x==null?'—':typeof x==='number'?fmt(x,5):String(x)
}
export function renderTable(detail) {
  if (!detail) return ''
  const thead=detail.header.map(h=>'<th scope="col">'+escape(h)+'</th>').join('')
  const rows=detail.rows.map(row=>'<tr>'+row.map((v,j)=>j?'<td>'+escape(cell(v))+'</td>':'<th scope="row">'+escape(cell(v))+'</th>').join('')+'</tr>').join('')
  return '<table><thead><tr>'+thead+'</tr></thead><tbody>'+rows+'</tbody></table>'
}

export function save(data,name,type='application/octet-stream') {
  const blob=data instanceof Blob?data:new Blob([data],{type})
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.download=name
  link.href=url
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}

export function csv(records) {
  const protect=x=>{
    let s=x==null?'':String(x)
    if (typeof x==='string' && !Number.isFinite(Number(x)) && /^[=+\-@\t\r]/.test(s)) s="'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }
  return '\ufeff'+records.map(row=>row.map(protect).join(',')).join('\r\n')+'\r\n'
}

export function chartCsv(plot) {
  if (plot.type==='grid') {
    const rows=[[plot.yLabel+' / '+plot.xLabel,...plot.x]]
    for (let j=0;j<plot.y.length;j++) rows.push([plot.y[j],...plot.z.map(a=>a[j])])
    return csv(rows)
  }
  const cols=plot.lines.flatMap(s=>[s.x,s.y])
  const rows=[plot.lines.flatMap(s=>[plot.xLabel,s.label])]
  if (plot.ticks&&plot.lines.every(s=>s.bars)) {
    // Keep the numeric coordinates too. A category is easy to lose if the
    // CSV is separated from the chart or plotted in a different order.
    rows[0].unshift(plot.xLabel+' / label')
    cols.unshift(plot.ticks)
  }
  const n=Math.max(...cols.map(x=>x.length))
  for (let i=0;i<n;i++) rows.push(cols.map(c=>c[i]))
  return csv(rows)
}

export function report(view,model,plot,picture,summary,sourceName,lang) {
  const title='LaneScope · '+view[lang]
  const t=(a,b)=>lang==='zh'?a:b
  const foot=summary.kind==='validation'?
    t('验证输出不含当前实时链路的设置或本地网络文件。','This record excludes active link settings and local network files.'):
    t('教学仿真。导入测量需另行保存原始网络文件。','Educational simulation. Retain the original network file for imported data.')
  const items=model.metrics.map(m=>'<div>'+escape(m.name)+'<b>'+escape(m.value)+' '+escape(m.unit)+'</b></div>').join('')
  return '<!doctype html><html lang="'+lang+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<title>'+escape(title)+'</title><style>body{max-width:950px;margin:3vw auto;padding:0 1rem;color:#20262c;font:15px/1.65 "Segoe UI","Noto Sans SC",sans-serif}'+
    'h1{font:700 30px/1.35 Cambria,"Noto Serif SC",serif}img{width:100%;height:auto}section{display:flex;gap:3vw;flex-wrap:wrap;margin:24px 0}b{display:block;font:600 19px Consolas,monospace}'+
    'article{overflow:auto}table{width:100%;font-size:14px;text-align:left;border-collapse:collapse}th,td{padding:.5rem;border-bottom:1px solid #ced5da}pre{white-space:pre-wrap;overflow-wrap:anywhere}'+
    '@media print{img,table,section{break-inside:avoid}article{overflow:visible}}</style><body><small>LaneScope　·　PAM4</small><h1>'+escape(title)+
    '</h1><p>'+escape(sourceName)+' · '+escape(plot.title)+'</p><section>'+items+'</section><img alt="'+escape(plot.title)+'" src="'+picture+'"><p>'+
    escape(model.note)+'</p><article>'+renderTable(model.detail)+'</article><h2>'+t('运行条件','Run conditions')+'</h2><pre>'+
    escape(JSON.stringify(summary,null,2))+'</pre><p>'+foot+'</p></body></html>'
}
