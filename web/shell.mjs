import { icon,logo } from './icons.mjs'
import { GROUPS,VIEWS,viewInfo } from './catalog.mjs'
import { PRESETS,preset } from '../src/presets.mjs'
import { CONTROLS } from '../src/settings.mjs'
import { escape } from './util.mjs'
import { fmt } from './charts.mjs'
import { viewHash } from './routes.mjs'

export function button(action,symbol,text,cls='',title=text) {
  return `<button type="button" class="${cls}" data-do="${action}" aria-label="${escape(title)}" title="${escape(title)}">${symbol?icon(symbol):''}${text?'<span>'+escape(text)+'</span>':''}</button>`
}

export function shell(t,lang) {
  return `<header class="topbar">
    <div class="brand-area">
      ${button('nav','menu','','mobile',t('导航','Navigation'))}
      <a class="brand" href="#eye" data-view="eye">${logo()}<span>LaneScope</span></a>
      <span class="brand-tag">PAM4 <i>/</i> ${t('高速链路实验台','LINK LAB')}</span>
    </div>
    <div class="actions">
      ${button('open','files',t('导入','Import'),'optional-label')}
      ${button('save','save',t('导出','Export'),'solid optional-label')}
      <i></i>
      ${button('lang','globe',lang==='zh'?'EN':'中文','language')}
      ${button('help','help','','help',t('操作指南','Guide'))}
      <a class="code-link" href="https://github.com/7w0nder5/019-lanescope" target="_blank" rel="noopener" aria-label="GitHub" title="GitHub">${icon('code',20)}</a>
    </div>
  </header>
  <button class="veil" data-do="dismiss" aria-label="${t('收起','Dismiss')}" hidden></button>
  <div class="layout">
    <aside id="nav">
      <div class="nav-header">
        <h2>${t('实验导航','Instruments')}</h2>
        ${button('search','search','','icon-only',t('查找仪器','Find instrument')+' /')}
        ${button('dismiss','close','','mobile',t('收起','Dismiss'))}
      </div>
      <nav aria-label="${t('实验导航','Instruments')}"></nav>
      <div class="nav-foot"><i class="green-dot"></i>${t('本地计算','Local computation')}<span>v1.0.0</span></div>
    </aside>
    <main>
      <div class="title-line">
        <div id="heading"></div>
        <div class="view-actions">
          ${button('compare','compare',t('保存对照','Snapshot'),'outline')}
          ${button('controls','taps',t('调参','Tune'),'outline tablet')}
        </div>
      </div>
      <div class="sub" id="intro"></div>
      <div id="alert" hidden role="alert"></div>
      <section id="output" aria-live="off">
        <div class="metrics" id="metrics"></div>
        <div id="baseline" hidden></div>
        <section class="instrument">
          <div class="screen-bar">
            <div id="plot-tabs" role="group" aria-label="${t('图表','Plot')}"></div>
            <div class="scope-btn">
              <span id="run" role="status"></span>
              ${button('expand','expand','','',t('放大图表','Expand chart'))}
            </div>
          </div>
          <div class="graph">
            <canvas tabindex="0"></canvas>
            <div class="probe" hidden><i></i><b></b><output></output></div>
            <div class="wait" hidden><span></span>${t('正在计算','Computing')}</div>
          </div>
          <div class="scope-bottom"><div id="legend"></div><span class="address"></span></div>
        </section>
        <div id="options"></div>
        <div class="readouts">
          <div class="section-title"><h2>${t('测量明细','Measurements')}</h2>${button('table','save','CSV','subtle')}</div>
          <div id="details" tabindex="0" role="region" aria-label="${t('测量明细','Measurements')}"></div>
        </div>
        <p class="footnote"></p>
      </section>
    </main>
    <aside id="controls"></aside>
  </div>`
}

export function navigation(s,t) {
  const here=viewInfo(s.id)
  return GROUPS.map((g,i)=>{
    const expanded=i===s.group
    return `<div class="nav-group ${i===here.group?'current':''}">
      <button data-group="${i}" aria-expanded="${expanded}">${icon(g.icon,19)}<span>${g[s.lang]}</span>${icon(expanded?'down':'right',14)}</button>
      <div class="nav-list" ${expanded?'':'hidden'}>${g.items.map(v=>
          `<a href="${escape(viewHash(s,v.id,{}))}" data-view="${v.id}" ${here===v?'aria-current="page"':''}><span>${v[s.lang]}</span></a>`).join('')}</div>
    </div>`
  }).join('')
}

export function heading(s,t) {
  const view=viewInfo(s.id),group=GROUPS[view.group]
  const index=String(view.index+1).padStart(2,'0')
  return `<div class="crumb">${group[s.lang]} ${icon('right',12)} <span>${index} / ${VIEWS.length}</span></div>
    <h1>${view[s.lang]}</h1>`
}

export function ratio(value,min,max) {
  return 100*(value-min)/(max-min)+'%'
}

export function controls(s,t) {
  const {lang,config}=s
  if (viewInfo(s.id).group===6) {
    const explanation=s.id==='replay'
      ?t('在图下选择通道和载荷。点「应用设置」把选择送到实时接收机。','Select the channel and payload below the chart. Apply settings to send them to the receiver.')
      :t('这里使用归档数据。导出的报告仅包含本页记录，实时链路的设置会保留。','This view uses archived data. Exports include only this record. Live settings are preserved.')
    const links=['transfer','pairs','precision','contrast','tie','replay','field'].filter(id=>id!==s.id)
    return `<div class="control-head"><h2>${icon('shield',18)}${t('验证记录','Validation')}</h2>
      ${button('dismiss','close','','mobile',t('收起','Close'))}</div>
      <div class="record-links">
        <p class="hint">${explanation}</p>
        <h3>${t('关联实验','Explore records')}</h3>
        ${links.map(id=>`<button data-view="${id}">${viewInfo(id)[lang]}${icon('right',14)}</button>`).join('')}
        <h3>${t('实时链路','Live link')}</h3>
        <button data-view="eye">${t('返回接收眼图','Return to eye')}${icon('right',14)}</button>
        ${button('presets','down',t('选择实验','Pick an experiment'),'outline')}
      </div>`
  }
  const groups=[t('快捷调节','Quick controls'),t('发送端','Transmitter'),t('通道几何','Board model'),t('噪声与抖动','Noise & jitter'),t('模拟前端','Analog & clock'),t('接收均衡','Equalizer'),t('专项参数','Special models')]
  const keys=s.controls===-1?['length','rate','noise','jitter','boost','phase','dfe']:
    Object.keys(CONTROLS).filter(key=>CONTROLS[key].group===s.controls)
  const source=s.source?.name??s.study?.label??preset(s.recipe)[lang]
  const label=s.source?t('本地网络','Local network'):t('当前实验','Experiment')
  const dropdown=groups.map((g,i)=>`<option value="${i-1}" ${i-1===s.controls?'selected':''}>${g}</option>`).join('')
  let annotation=''
  if (s.source) annotation=t('已接入本地网络，仿真走线参数仅用于板级对照。','Local network active. Board controls affect board references only.')
  if (viewInfo(s.id).group===5&&s.id!=='confidence')
    annotation=t('独立统计模型，使用本组参数。物理通道设置另存。','Separate statistical model. Physical link settings are preserved.')
  return `<div class="control-head"><h2>${icon('taps',18)}${t('实验参数','Controls')}</h2>
    ${button('reset','reset',t('重置','Reset'),'subtle')}
    ${button('dismiss','close','','mobile',t('收起','Close'))}</div>
    <button class="preset" data-do="presets"><span><small>${label}${s.modified?' · '+t('已调整','Edited'):''}</small><strong>${escape(source)}</strong></span>${icon('down',16)}</button>
    <div class="fieldset">
      <label class="control-group"><select id="control-group" aria-label="${t('参数分组','Parameter group')}">${dropdown}</select>${icon('down',14)}</label>
      ${annotation?'<p class="hint">'+annotation+'</p>':''}
      ${keys.map(k=>control(k,config[k],s)).join('')}
    </div>
    <div class="apply-foot"><p>${t('松开滑块自动重算','Recalculates on release')}</p>${button('run','reset',t('重新运行','Run again'),'outline')}</div>`
}

function control(k,value,s) {
  const d=CONTROLS[k],text=d[s.lang]
  const title=d.unit?text+' ('+d.unit+')':text
  const disabled=s.source&&d.group===1?'disabled':''
  if (d.choices) {
    const items=d.choices.map(x=>{
      const tx=x==='tracking'&&s.lang==='zh'?'跟踪':x==='fixed'&&s.lang==='zh'?'固定':x
      return `<option value="${x}" ${value===x?'selected':''}>${tx}</option>`
    }).join('')
    return `<label class="setting choice"><span>${text}</span><select data-key="${k}" ${disabled}>${items}</select></label>`
  }
  const limits=`min="${d.min}" max="${d.max}" aria-label="${escape(title)}" data-key="${k}" value="${value}" ${disabled}`
  const large=k==='seed'||k==='chainSeed'
  const unit=d.unit?`<small>${d.unit}</small>`:''
  return `<div class="setting ${large?'big':''}"><label><span>${text}</span><b><input type="number" step="any" ${limits}>${unit}</b></label>
    ${large?'':`<input type="range" step="${d.step}" ${limits} style="--progress:${ratio(value,d.min,d.max)}">`}</div>`
}

export function optionControls(list) {
  return list.map(o=>{
    if (o.choices) {
      const entries=o.choices.map(item=>{
        const [key,text]=Array.isArray(item)?item:[item,item]
        return `<option value="${escape(key)}" ${key===o.value?'selected':''}>${escape(text)}</option>`
      })
      return `<label>${o.label}<select data-option="${o.key}">${entries.join('')}</select></label>`
    }
    return `<label>${o.label}<input type="number" data-option="${o.key}" min="${o.min}" max="${o.max}" step="${o.step}" value="${o.value}">${o.unit}</label>`
  }).join('')
}
export function metricCards(metrics) {
  return metrics.map(m=>`<div class="metric ${escape(m.tone)}"><small>${escape(m.name)}</small><div><strong>${escape(m.value)}</strong><em>${escape(m.unit)}</em></div></div>`).join('')
}

export function picker(s,t,experiments) {
  const items=experiments?PRESETS:VIEWS
  const placeholder=experiments?t('搜索实验名称','Search experiments'):t('搜索仪器或分析方法','Search an instrument or method')
  return `<label class="search">${icon('search')}<input id="search" autocomplete="off" placeholder="${placeholder}" aria-label="${placeholder}"></label>
  <div class="picker-hint"><span id="matches" role="status" aria-atomic="true"></span><span>↑ ↓　Enter　Esc</span></div>
  <div class="picker-list">${items.map((item,i)=>{
    const number=String(i+1).padStart(2,'0')
    const info=experiments?fmt(item.config.rate,4)+' GBd · '+item.config.length+' mm':GROUPS[item.group][s.lang]
    const terms=[number,item.zh,item.en,item.id,info]
    if (!experiments) terms.push(GROUPS[item.group].zh,GROUPS[item.group].en)
    return `<button data-${experiments?'preset':'view'}="${item.id}" data-find="${escape(terms.join(' '))}"><small>${number}</small><span>${item[s.lang]}</span><em>${info}</em>${icon('right',14)}</button>`
  }).join('')}</div>`
}
