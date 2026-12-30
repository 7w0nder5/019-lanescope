import { $, $$,escape,renderTable,save,csv,chartCsv,report } from './util.mjs'
import { shell,button,navigation,heading,controls,metricCards,optionControls,picker,ratio } from './shell.mjs'
import { GROUPS,VIEWS,viewInfo } from './catalog.mjs'
import { PRESETS,preset } from '../src/presets.mjs'
import { settings,CONTROLS,readProject,projectJson } from '../src/settings.mjs'
import { renderPlot,probePlot,COLORS } from './plot.mjs'
import { icon } from './icons.mjs'
import { fmt,probability } from './charts.mjs'
import { clamp } from '../src/math.mjs'
import { readRoute,publicRecipe,viewHash } from './routes.mjs'

const workerScript=/*WORKER*/''
const workerUrl=URL.createObjectURL(new Blob([workerScript],{type:'text/javascript'}))
const worker=new Worker(workerUrl)
const s={lang:new URLSearchParams(location.search).get('lang')==='en'?'en':'zh',
  id:'eye',recipe:PRESETS[0].id,config:settings(),source:null,modified:false,
  group:0,controls:-1,plot:0,options:{},baseline:null,rawBins:false}
const t=(zh,en)=>s.lang==='zh'?zh:en
const dialog=$('#dialog')
let seq=0,result=null,geo=null,toastTimer,loading=false,pin=false,probeX=0,probeY=0
let acceptedSource=null,sourcePending=false
const current=()=>viewInfo(s.id)
const isValidation=()=>current().group===6
const plot=()=>result?.model.plots[s.plot]
const sourceName=()=>s.source?.name??s.study?.label??preset(s.recipe)[s.lang]
function notify(message) {
  clearTimeout(toastTimer)
  $('#notice').hidden=false
  $('#notice').textContent=message
  toastTimer=setTimeout(()=>{$('#notice').hidden=true},3500)
}
function modal(title,content) {
  dialog.innerHTML=`<div class="dialog-header"><h2>${escape(title)}</h2>${button('dismiss','close','','',t('关闭','Close'))}</div><div class="dialog-content">${content}</div>`
  if (!dialog.open) dialog.showModal()
  $('#search')?.focus()
  if ($('#search')) filterPicker()
}

function chooseResult(step) {
  const items=$$('.picker-list button:not([hidden])')
  const old=$('.picker-list .chosen')
  let index=items.indexOf(old)
  old?.classList.remove('chosen')
  if (!items.length) {
    $('#matches').textContent=t('无匹配项','No matches')
    return
  }
  index=step===0?0:(index+items.length+step)%items.length
  const row=items[index]
  row.classList.add('chosen')
  row.scrollIntoView({block:'nearest'})
  $('#matches').textContent=(index+1)+' / '+items.length+' · '+row.querySelector('span').textContent
}
function filterPicker() {
  const query=$('#search').value.trim().toLowerCase().split(/\s+/)
  for(const item of $$('[data-find]')) {
    const text=item.dataset.find.toLowerCase()
    item.hidden=!query.every(q=>text.includes(q))
  }
  chooseResult(0)
}

function dismiss() {
  if (dialog.open) dialog.close()
  document.body.classList.remove('with-nav','with-controls')
  $('.veil').hidden=true
}
function refreshMenu() {
  $('nav').innerHTML=navigation(s,t)
  $('#controls').innerHTML=controls(s,t)
  $('#heading').innerHTML=heading(s,t)
  $('#intro').textContent=s.lang==='zh'?current().helpZh:current().helpEn
  const snapshot=$('[data-do="compare"]')
  snapshot.title=s.baseline?t('清除对照','Clear snapshot'):t('保存对照','Snapshot')
  snapshot.querySelector('span').textContent=snapshot.title
  snapshot.setAttribute('aria-label',snapshot.title)
  $('[data-do="compare"]').hidden=isValidation()
  const controlsButton=$('[data-do="controls"]')
  const controlsName=isValidation()?t('记录','Records'):t('调参','Tune')
  controlsButton.querySelector('span').textContent=controlsName
  controlsButton.title=controlsName
  controlsButton.setAttribute('aria-label',controlsName)
  document.title=current()[s.lang]+' · LaneScope'
}
function refreshShell() {
  document.documentElement.lang=s.lang==='zh'?'zh-CN':'en'
  $('#root').innerHTML=shell(t,s.lang)
  refreshMenu()
  const canvas=$('canvas')
  observer.disconnect()
  observer.observe(canvas)
  canvas.onpointermove=event=>{
    if (!pin && !loading && event.pointerType!=='touch') probe(event.offsetX,event.offsetY)
  }
  canvas.onpointerleave=()=>{if(!pin) $('.probe').hidden=true}
  canvas.onclick=event=>{
    if (loading) return
    const wasPinned=pin
    pin=!pin
    if (wasPinned) $('.probe').hidden=true
    else probe(event.offsetX,event.offsetY)
  }
  canvas.onkeydown=e=>{
    if (!geo||loading) return
    if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault()
      const delta=e.shiftKey?12:3
      pin=true
      probe(probeX+delta*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),probeY+delta*((e.key==='ArrowDown')-(e.key==='ArrowUp')))
    }
  }
}
function syncAddress(push=false) {
  const hash=viewHash(s)
  const recipe=publicRecipe(s)
  if (hash===location.hash&&history.state?.recipe===recipe) return
  if (push&&hash!==location.hash) history.pushState({recipe},'',hash)
  else history.replaceState({recipe},'',hash)
}
function navigate(id,update=true,options={}) {
  const v=VIEWS.find(x=>x.id===id)??VIEWS[0]
  s.id=v.id
  s.group=v.group
  s.controls=v.controls
  s.options=options
  s.plot=0
  dismiss()
  syncAddress(update)
  refreshMenu()
  $('#controls').scrollTop=0
  window.scrollTo(0,0)
  run()
}
function loadPreset(key,route=null) {
  const p=preset(key)
  s.recipe=p.id
  s.study=null
  s.source=null
  s.config={...p.config}
  s.modified=false
  navigate(route?.id??p.view,!route,route?.options)
}
function openAddress() {
  const route=readRoute(location.hash)
  if (!route) {
    const invalid=Boolean(location.hash)
    if (result) syncAddress()
    else navigate('eye',false)
    if (invalid) notify(t('链接中的实验或参数无效，未载入。','Invalid experiment link. Selection was not loaded.'))
    return
  }
  // Returning to a named example can restore its recipe. A bare view change
  // always keeps local files and manual edits in the active project.
  const recipe=route.recipe??(publicRecipe(s)?history.state?.recipe:null)
  if (recipe&&PRESETS.some(x=>x.id===recipe)&&recipe!==publicRecipe(s)) return loadPreset(recipe,route)
  navigate(route.id,false,route.options)
}
function status(isBusy) {
  loading=isBusy
  $('#output').setAttribute('aria-busy',String(isBusy))
  $('.wait').hidden=!isBusy
  const el=$('#run')
  el.innerHTML='<i></i>'+ (isBusy?t('计算中','Running'):current().group===6&&s.id!=='replay'?t('归档','Record'):t('已完成','Complete'))
  for (const action of ['save','table','compare']) $('[data-do="'+action+'"]').disabled=isBusy||!result
  for (const button of $$('[data-do="apply"],[data-plot],[data-do="bins"]')) button.disabled=isBusy||!result
  if (!result) $('[data-do="bins"]').hidden=true
}
function errorOut(message) {
  result=null
  geo=null
  status(false)
  $('#alert').hidden=false
  $('#alert').textContent=t('无法计算，请检查参数或重新载入实验。','Check the settings or load another experiment. ')+' '+message
  $('#output').hidden=true
  document.body.classList.remove('expanded')
}
function run() {
  syncAddress()
  if (s.options.symbol!==undefined) s.options.symbol=Math.min(s.options.symbol,s.config.count-1)
  const request={id:s.id,lang:s.lang,config:s.config,options:s.options}
  if (s.source!==acceptedSource || sourcePending) {
    request.source=s.source
    sourcePending=true
  }
  $('#alert').hidden=true
  $('#output').hidden=false
  document.documentElement.dataset.ready='busy'
  status(true)
  worker.postMessage({seq:++seq,request})
}
worker.onmessage=event=>{
  if (event.data.seq!==seq) return
  if (event.data.download) {
    const {data,ext,type}=event.data.download
    save(data,'LaneScope-'+s.config.seed+'-'+event.data.kind+'.'+ext,type)
    return
  }
  if (event.data.error) {
    if (s.source!==acceptedSource) {
      s.source=acceptedSource
      notify(event.data.error)
      refreshMenu()
      // Synchronize the worker even if another request was still queued.
      run()
      return
    }
    document.documentElement.dataset.ready='error'
    errorOut(event.data.error)
    return
  }
  acceptedSource=s.source
  sourcePending=false
  result=event.data.result
  const {model:m}=result
  if (s.plot>=m.plots.length) s.plot=0
  $('#details').innerHTML=renderTable(m.detail)
  $('.readouts').hidden=!m.detail
  $('.footnote').textContent=m.note
  $('#options').innerHTML=optionControls(m.options??[])
  if (m.apply) $('#options').insertAdjacentHTML('beforeend',button('apply','check',t('应用设置','Apply settings'),'solid'))
  compare()
  status(false)
  showPlot()
  document.documentElement.dataset.view=s.id
  document.documentElement.dataset.ready='yes'
}
worker.onerror=event=>{errorOut(event.message);document.documentElement.dataset.ready='error'}
function compare() {
  const box=$('#baseline')
  box.hidden=!s.baseline||isValidation()
  if (box.hidden||!result) return
  const a=s.baseline,b=result.summary
  const delta=b.dfe.ber-a.dfe.ber
  const message=`${t('DFE 误码率','DFE bit error rate')}　A ${probability(a.dfe.ber)} → B ${probability(b.dfe.ber)}　Δ BER ${delta>0?'+':''}${fmt(delta,5)}`
  box.innerHTML=`<span>${escape(message)}</span>${button('restore','reset',t('恢复 A','Restore A'),'subtle')}${button('compare','close','','',t('清除','Clear'))}`
}
function draw() {
  if (!plot()) return
  const canvas=$('canvas')
  geo=renderPlot(canvas,plot(),s.rawBins)
  if (!geo) return
  probeX=(geo.l+geo.r)/2
  probeY=(geo.top+geo.bottom)/2
  $('.probe').hidden=true
  pin=false
}
const observer=new ResizeObserver(()=>draw())
function showPlot() {
  const chart=plot()
  const raw=$('[data-do="bins"]')
  raw.hidden=!chart.eye
  raw.setAttribute('aria-pressed',String(s.rawBins))
  const data=result.model
  $('#metrics').innerHTML=metricCards(chart.metrics??data.metrics)
  for(const [i,tr] of $$('#details tbody tr').entries()){
    const active=chart.row===i
    tr.classList.toggle('shown',active)
    if (active) tr.setAttribute('aria-current','true')
    else tr.removeAttribute('aria-current')
  }
  const caption=$('.trace-caption')
  caption.hidden=!chart.eye
  if(chart.eye) caption.textContent=s.rawBins?
      t('每个色块对应一个相位和电平区间。把光标移到色块上，读取这格的样本数。','Each cell covers one phase and level bin. Place the cursor on a cell to read its sample count.'):
      t('越亮的地方样本越多。每幅图单独定标，沿电平轴平滑显示。光标读的是平滑前的样本数。','Brighter bins hold more samples. Each plot has its own scale and smooths across levels. The cursor reads the original counts.')
  $('#plot-tabs').innerHTML=result.model.plots.map((item,i)=>
    `<button type="button" data-plot="${i}" aria-pressed="${s.plot===i}">${escape(item.title)}</button>`).join('')
  const button=$('[data-plot="'+s.plot+'"]')
  const wrapper=$('#plot-tabs')
  wrapper.scrollLeft=button.offsetLeft+button.offsetWidth>wrapper.clientWidth?button.offsetLeft:0
  $('canvas').setAttribute('aria-label',current()[s.lang]+' · '+chart.title+' · '+chart.xLabel+' / '+chart.yLabel)
  const legend=$('#legend')
  if (chart.type==='line'&&!chart.overlay) {
    legend.innerHTML=chart.lines.slice(0,8).map((line,i)=>`<span><i style="background:${COLORS[(line.color??i)%COLORS.length]}"></i>${escape(line.label)}</span>`).join('')
  } else if (chart.eye) {
    const gaps=chart.openings?.some(g=>g&&g.gap>0)
    legend.innerHTML=`<span><i></i>${t('采样密度','Density')}</span><span><i class="dash"></i>${t('判决门限','Thresholds')}</span>`+
      (gaps?`<span><i class="gap"></i>${t('中心眼高','Open gaps')}</span>`:'')
  } else legend.textContent=chart.title
  $('.address').textContent=current().group===6?t('归档复算','Archived data'):s.source?s.source.name:
    current().group===5&&s.id!=='confidence'?'MODEL / '+s.config.chainSeed:s.config.rate+' GBd  ·  '+s.config.pattern
  draw()
}

function probe(x,y) {
  if (!geo||!plot()) return
  const box=$('.probe')
  const {l,r,top,bottom}=geo
  probeX=clamp(x,l,r)
  probeY=clamp(y,top,bottom)
  box.hidden=false
  box.style.setProperty('--x',probeX+'px')
  box.style.setProperty('--y',probeY+'px')
  const output=box.querySelector('output')
  output.textContent=probePlot(plot(),geo,probeX,probeY).join('\n')
  output.style.top=clamp(probeY-output.offsetHeight/2,0,geo.height-output.offsetHeight)+'px'
  output.style.left=clamp(probeX>(l+r)/2?probeX-output.offsetWidth-12:probeX+12,0,geo.width-output.offsetWidth)+'px'
}

function importDialog() {
  const file=(key,title,accept)=>`<label class="file">${icon('upload')}<span>${title}</span><input type="file" data-file="${key}" accept="${accept}"></label>`
  modal(t('导入文件','Import files'),`<p>${t('选 JSON 恢复项目参数，选 S2P 或 S4P 接入当前仿真。文件只在本机读取。','Choose JSON to restore settings or S2P or S4P to simulate a network. Files stay on this device.')}</p>
    ${file('project',t('项目参数 · JSON','Project · JSON'),'.json')}
    ${file('s2p',t('双端口网络 · S2P','Two-port · S2P'),'.s2p')}
    <label class="pair">${t('四端口配对 · 近端 | 远端','Port pairs · near | far')}
      <select id="pairs"><option value="13|24">1,3 | 2,4</option><option value="12|34">1,2 | 3,4</option><option value="14|23">1,4 | 2,3</option></select>
    </label>
    ${file('s4p',t('差分网络 · S4P','Differential · S4P'),'.s4p')}
    <p>Touchstone 1.x · RI / MA / DB · 24 MiB<br>${t('S4P 按上面的端口配对转换为差模。先按实际接线核对端口顺序，并确认文件的频率范围覆盖符号率的一半。','The selected pairs define the differential ports. Check the wiring. The file must cover the Nyquist frequency.')}</p>
    ${s.source?button('disconnect','close',t('断开实测网络','Disconnect network'),'outline'):''}`)
}
async function loadFile(input) {
  const file=input.files[0]
  if (!file) return
  try {
    const type=input.dataset.file
    if (file.size>(type==='project'?65536:24*1024**2)) throw Error(t('文件过大','File too large'))
    const order=$('#pairs').value
    const text=await file.text()
    if (type==='project') {
      s.config=readProject(text)
      s.study=null
      s.modified=true
      s.source=null
    } else {
      s.source={text,name:file.name,ports:type==='s2p'?2:4,order}
    }
    navigate('eye')
  } catch(e) {
    input.value=''
    let notice=dialog.querySelector('[role="alert"]')
    if (!notice) {
      notice=document.createElement('p')
      notice.setAttribute('role','alert')
      input.closest('label').after(notice)
    }
    notice.textContent=e.message
    notice.scrollIntoView({block:'nearest'})
  }
}

function exportsDialog() {
  const item=(key,text)=>button(key,'save',text,'download')
  if (isValidation()) {
    modal(t('导出验证记录','Export validation record'),`<p>${t('这里只导出当前验证记录。要导出正在仿真的链路，请先切回接收眼图。','Only this validation view is included. Return to a live instrument to export the active link.')}</p>
      ${item('report',t('验证报告','Validation report')+' · HTML')}
      ${item('results',t('数据与条件','Data and settings')+' · JSON')}
      ${item('image',t('当前图表','Current chart')+' · PNG')}
      ${item('csv',t('图表数值','Plot samples')+' · CSV')}
      ${item('table',t('验证明细','Record details')+' · CSV')}`)
    return
  }
  modal(t('导出当前实验','Export experiment'),`<p>${t('项目文件保存链路设置。请单独保管导入的原始网络数据。','Projects contain link settings. Keep any imported network file separately.')}</p>
    ${item('config',t('项目参数','Project settings')+' · JSON')}
    ${item('image',t('当前图表','Current chart')+' · PNG')}
    ${item('csv',t('图表数值','Plot samples')+' · CSV')}
    ${item('table',t('数据明细','Data table')+' · CSV')}
    ${item('wire',t('逐符号数据','Payload trace')+' · CSV')}
    ${item('capture',t('ADC 二进制记录','Binary ADC capture')+' · LSC1')}
    ${item('sweep',t('当前双端口通道','Active two-port network')+' · S2P')}
    ${item('taps',t('浮点和硬件系数','Floating and hardware taps')+' · JSON')}
    ${item('report',t('独立实验报告','Standalone report')+' · HTML')}
    ${item('results',t('链路指标','Link metrics')+' · JSON')}`)
}
function exportResult(key) {
  if (!result||loading) return
  const record=isValidation()
  if (record&&!['report','results','image','csv','table'].includes(key)) return
  const name='LaneScope-'+s.id+'-'+(record?'record':s.config.seed)
  const data=result.model
  if (['wire','capture','sweep','taps'].includes(key)) worker.postMessage({seq,request:{download:key}})
  if (key==='image') $('canvas').toBlob(b=>{if(b)save(b,name+'.png')})
  if (key==='config') save(projectJson(s.config),name+'.json','application/json')
  if (key==='csv') save(chartCsv(plot()),name+'.csv','text/csv;charset=utf-8')
  if (key==='table'&&data.detail) save(csv([data.detail.header,...data.detail.rows]),name+'-table.csv','text/csv;charset=utf-8')
  if (key==='report') {
    const conditions=record?result.summary:{...result.summary,options:s.options}
    const source=record?t('验证记录','Validation record'):sourceName()
    const panel=plot().metrics?{...data,metrics:plot().metrics}:data
    save(report(current(),panel,plot(),$('canvas').toDataURL(),conditions,source,s.lang),name+'.html','text/html;charset=utf-8')
  }
  if (key==='results') {
    const values=record?{...result.summary,detail:data.detail}:result.summary
    save(JSON.stringify(values,null,2),name+'-results.json','application/json')
  }
  dismiss()
}
function help() {
  modal(t('使用指南','Quick guide'),`<ol>
    <li>${t('点「实验参数」下方的实验名可切换预设。只想换图、保留当前设置时，从「实验导航」选择。','Select the experiment name under Controls to load a preset. Use Instruments to switch views and keep your current settings.')}</li>
    <li>${t('拖动滑块或直接输入数字。松开或按回车后自动重算。','Drag a slider or enter a value. Release it or press Enter to recalculate.')}</li>
    <li>${t('点图锁定光标，再点一次释放。方向键移动，按住 Shift 加快。','Click to pin or release the cursor. Use the arrow keys to move it, Shift for larger steps.')}</li>
    <li>${t('眼图工具栏的「原始分箱」关闭平滑和轨迹叠加。换接收路径时，图下读数与表中标出的行一起切换。','Raw bins disables smoothing and the trace overlay. The eye readouts and highlighted table row follow the selected receiver.')}</li>
    <li>${t('点「保存对照」记下当前链路 A，再改一个参数。图上方显示 A、B 两次的 DFE 误码率和差值。点「恢复 A」可退回原设置。','Select Snapshot to save link A, then change one setting. Compare the two DFE bit error rates above the chart. Restore A brings back the original settings.')}</li>
    <li>${t('按 / 搜索仪器，用 ↑ ↓ 选择，按回车打开。Esc 关闭弹窗或退出放大。','Press / to search. Use ↑ ↓ to select and Enter to open. Esc dismisses a dialog or enlarged plot.')}</li>
    <li>${t('网址可复现内置实验、量程配对或指定的回放通道。手动改动请导出项目，另存实测网络文件。','Links restore built-in experiments, format pairs or a replay channel. Export edited settings as a project and keep network files separately.')}</li>
    </ol><p>${t('「实测回放」里，公开测量提供 S 参数，载荷与误码数来自仿真。这些结果可供复算，实物验收仍需上板测量。','Measurement replay uses published S-parameters. The simulator generates the payload and counts the bit errors. Hardware sign-off still requires bench measurements.')}</p>`)
}
function expand() {
  const enabled=document.body.classList.toggle('expanded')
  const b=$('[data-do="expand"]')
  b.innerHTML=icon(enabled?'shrink':'expand')
  b.title=enabled?t('还原','Restore'):t('放大图表','Expand chart')
  b.setAttribute('aria-label',b.title)
}
function action(name) {
  switch(name) {
    case 'nav':case 'controls':
      dismiss()
      document.body.classList.add('with-'+name)
      $('.veil').hidden=false
      break
    case 'presets':case 'search':
      modal(name==='presets'?t('选择实验','Experiments'):t('查找仪器','Find instrument'),picker(s,t,name==='presets'))
      break
    case 'dismiss':dismiss();break
    case 'lang':
      s.lang=s.lang==='zh'?'en':'zh'
      if (location.protocol!=='file:') {
        const url=new URL(location.href)
        if (s.lang==='en') url.searchParams.set('lang','en')
        else url.searchParams.delete('lang')
        history.replaceState(history.state,'',url.href)
      }
      document.body.classList.remove('expanded')
      refreshShell()
      run()
      break
    case 'open':importDialog();break
    case 'disconnect':s.source=null;dismiss();refreshMenu();run();break
    case 'save':exportsDialog();break
    case 'help':help();break
    case 'reset':
      s.config={...(s.study?.config??preset(s.recipe).config)}
      s.source=null
      s.modified=false
      s.options={}
      refreshMenu()
      run()
      break
    case 'apply':
      s.config=settings({...s.config,...result.model.apply})
      if (result.model.study) {
        const {channel,replica}=result.model.study
        s.study={label:'ID '+channel+' / '+replica,config:{...s.config}}
        s.source=null
        s.modified=false
        navigate('compare')
        break
      }
      s.modified=true
      refreshMenu()
      run()
      break
    case 'run':dismiss();run();break
    case 'compare':
      s.baseline=s.baseline?null:{...result.summary,source:s.source,recipe:s.recipe,study:s.study}
      refreshMenu()
      compare()
      break
    case 'restore':
      s.config={...s.baseline.config}
      s.recipe=s.baseline.recipe
      s.study=s.baseline.study
      s.source=s.baseline.source
      s.modified=true
      refreshMenu()
      run()
      break
    case 'bins':
      if (loading||!plot()?.eye) break
      s.rawBins=!s.rawBins
      showPlot()
      break
    case 'expand':expand();break
    default:exportResult(name)
  }
}

document.addEventListener('click',e=>{
  const target=e.target.closest('button,a[data-view]')
  if (!target) return
  const d=target.dataset
  if (target.tagName==='A'&&(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)) return
  if (d.view!==undefined) {e.preventDefault();navigate(d.view)}
  else if (d.preset!==undefined) loadPreset(d.preset)
  else if (d.group!==undefined) {
    const idx=Number(d.group)
    s.group=s.group===idx?-1:idx
    $('nav').innerHTML=navigation(s,t)
    $('[data-group="'+idx+'"]').focus({preventScroll:true})
    if (s.group===idx) $('[data-group="'+idx+'"]').scrollIntoView({block:'nearest'})
  } else if (d.plot!==undefined) {
    s.plot=Number(d.plot)
    showPlot()
    $('[data-plot="'+s.plot+'"]').focus({preventScroll:true})
  } else if (d.do) action(d.do)
})
document.addEventListener('input',e=>{
  const input=e.target
  if (input.id==='search') filterPicker()
  if (input.type==='range') {
    input.style.setProperty('--progress',ratio(input.valueAsNumber,Number(input.min),Number(input.max)))
    input.closest('.setting').querySelector('input[type="number"]').value=input.value
  }
})
document.addEventListener('change',e=>{
  const el=e.target
  const {key,option,file}=el.dataset
  if (file) {loadFile(el);return}
  if (el.id==='control-group') {
    s.controls=Number(el.value)
    $('#controls').innerHTML=controls(s,t)
    $('#control-group').focus()
  } else if (key) {
    const def=CONTROLS[key]
    const v=typeof def.initial==='number'?Number(el.value):el.value
    try {
      if (el.value==='') throw RangeError(t('请输入数值','Enter a value'))
      s.config=settings({...s.config,[key]:v})
      s.modified=true
      const pair=el.closest('.setting').querySelector('input[type="range"]')
      if (pair) {
        pair.value=v
        pair.style.setProperty('--progress',ratio(v,def.min,def.max))
      }
      $('.preset small').textContent=(s.source?t('本地网络','Local network'):t('当前实验','Experiment'))+t(' · 已调整',' · Edited')
      run()
    } catch(error) {el.value=s.config[key];notify(error.message)}
  } else if (option) {
    const opt=result.model.options.find(x=>x.key===option)
    if (!el.value||(!opt.choices&&!el.checkValidity())) {el.value=opt.value;return}
    s.options[option]=typeof opt.value==='number'?Number(el.value):el.value
    run()
  }
})
document.addEventListener('keydown',e=>{
  if (e.isComposing||e.defaultPrevented) return
  if (e.key==='Escape') {
    dismiss()
    if (document.body.classList.contains('expanded')) expand()
    pin=false
    $('.probe').hidden=true
  } else if (e.key==='Enter'&&e.target.type==='number') {
    e.target.blur()
  } else if (e.target.id==='search'&&!e.ctrlKey&&!e.metaKey&&!e.altKey) {
    if (e.key==='ArrowDown'||e.key==='ArrowUp') {
      e.preventDefault()
      chooseResult(e.key==='ArrowDown'?1:-1)
    } else if (e.key==='Enter') {
      e.preventDefault()
      $('.picker-list .chosen:not([hidden])')?.click()
    }
  } else if (e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!dialog.open&&!e.target.matches('input, select, textarea')) {
    e.preventDefault()
    action('search')
  }
})
window.addEventListener('hashchange',openAddress)
dialog.addEventListener('click',e=>{
  if (e.target!==dialog) return
  const b=dialog.getBoundingClientRect()
  if (e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom) dismiss()
})
refreshShell()
openAddress()
