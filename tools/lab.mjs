#!/usr/bin/env node
import { existsSync,readFileSync,writeFileSync,mkdirSync,statSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { PRESETS,preset } from '../src/presets.mjs'
import { readProject,projectJson } from '../src/settings.mjs'
import { readNetwork,PORT_ORDERS } from '../src/mixed.mjs'
import { simulate } from '../src/link.mjs'
import { artifact,fullSummary,readCapture } from '../src/exchange.mjs'
import { feedbackChain,modelFromSeed } from '../src/feedback.mjs'
import { sliced } from '../src/symbols.mjs'
import { score } from '../src/equalizer.mjs'
import { transmitCoded } from '../src/coded.mjs'
import { configureTaps } from '../src/analysis.mjs'
import { deembedFixtures } from '../src/fixture.mjs'
import { writeTouchstone } from '../src/touchstone.mjs'
import { draw,trial,COLUMNS } from '../validation/paired/experiment.mjs'
import { DESIGN,END,transferReport,transferTrial } from '../src/transfer.mjs'

const help=[
  'node tools/lab.mjs list',
  'node tools/lab.mjs run PRESET_OR_JSON [--s2p FILE | --s4p FILE --order "13|24"] [--out NEW_DIR] [--coded] [--tune]',
  'node tools/lab.mjs model SEED',
  'node tools/lab.mjs trial CHANNEL_ID REPLICA [--out NEW_DIR]',
  'node tools/lab.mjs transfer [HELD_OUT_CHANNEL]',
  'node tools/lab.mjs capture FILE',
  'node tools/lab.mjs deembed MEASURED.s2p LEFT.s2p RIGHT.s2p NEW_DIR'
].join('\n')
const json=x=>JSON.stringify(x,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v,2)+'\n'
function read(path) {
  if (statSync(path).size>24*1024**2) throw RangeError('Input exceeds 24 MiB')
  return readFileSync(path,'utf8')
}
function output(dir) {
  const folder=resolve(dir)
  mkdirSync(folder)
  return (file,content)=>writeFileSync(join(folder,file),content,{flag:'wx'})
}
function parse(args) {
  const options=new Map()
  for (let j=0;j<args.length;j++) {
    const key=args[j]
    if (options.has(key)) throw Error('Repeated '+key)
    if (['--coded','--tune'].includes(key)) options.set(key,true)
    else if (['--s2p','--s4p','--order','--out'].includes(key)) {
      const value=args[++j]
      if (!value||value.startsWith('--')) throw Error('Missing value for '+key)
      options.set(key,value)
    } else throw Error('Unknown option '+key)
  }
  if (options.has('--s2p')&&options.has('--s4p')) throw Error('Select one network')
  if (options.has('--s4p')!==options.has('--order')) throw Error('Four-port data require --order')
  if (options.has('--order')&&!Object.hasOwn(PORT_ORDERS,options.get('--order'))) throw Error('Invalid port pairs')
  return options
}

function execute(source,args) {
  const options=parse(args)
  const known=PRESETS.some(p=>p.id===source)
  if (known&&existsSync(source)&&statSync(source).isFile())
    throw Error('Ambiguous project and preset. Use ./'+source+' for the file or examples/'+source+'.json for the preset')
  const c=typeof source==='object'?source:known?preset(source).config:readProject(read(source))
  let network=null
  if (options.has('--s2p')) network=readNetwork(read(options.get('--s2p')),2)
  if (options.has('--s4p')) network=readNetwork(read(options.get('--s4p')),4,options.get('--order'))
  const link=simulate(c,network)
  const summary=fullSummary(link)
  if (options.has('--coded')) {
    const r=transmitCoded(c,network)
    summary.coded={words:r.words,bits:r.bits,preBer:r.preBer,postBer:r.postBer,failures:r.failures,
      miscorrections:r.miscorrections,recovered:r.recovered,residual:r.residual}
  }
  if (options.has('--tune')) {
    const {clock,data}=link
    summary.holdout=configureTaps(c,clock.values,data.symbols,data.trainStart,data.payloadStart)
  }
  if (options.has('--out')) {
    const write=output(options.get('--out'))
    write('project.json',projectJson(c))
    write('summary.json',json(summary))
    for (const kind of ['wire','capture','sweep','taps']) {
      const {ext,data}=artifact(link,kind)
      write(kind+'.'+ext,data)
    }
  }
  return summary
}

function command(args) {
  const [name,a,...rest]=args
  if (!name||name==='--help') return help
  if (name==='list'&&args.length===1) return PRESETS.map(p=>[p.id,p.zh,p.en].join('\t')).join('\n')
  if (name==='run'&&a) return execute(a,rest)
  if (name==='transfer'&&args.length<=2) {
    const report=transferReport(JSON.parse(readFileSync(new URL('../validation/transfer.json',import.meta.url))))
    if(a===undefined)return report
    if(!/^[1-9][0-9]*$/.test(a)||Number(a)<DESIGN||Number(a)>=END)
      throw RangeError('Held-out channel '+DESIGN+' to '+(END-1))
    return {report,replay:transferTrial(Number(a),report.policy.power)}
  }
  if (name==='trial'&&[3,5].includes(args.length)) {
    if (!/^(0|[1-9][0-9]*)$/.test(a)||!['0','1'].includes(rest[0])) throw Error('Expected channel ID and replica 0 or 1')
    if (args.length===5&&rest[1]!=='--out') throw Error('Expected --out NEW_DIR')
    const id=Number(a),replica=Number(rest[0]),config=draw(id,replica)
    const row=trial(id,replica).split(',').map(Number)
    if (args.length===5) execute(config,rest.slice(1))
    return {record:Object.fromEntries(COLUMNS.map((key,k)=>[key,row[k]])),config}
  }
  if (name==='model'&&args.length===2) {
    if (!/^(0|[1-9][0-9]*)$/.test(a)) throw Error('Decimal seed required')
    const config=modelFromSeed(Number(a))
    const {pi,transition,loss,raw,ideal,ber,ser,burst,tail}=feedbackChain(config)
    return {config,pi,transition,loss,raw,ideal,ber,ser,burst,tail}
  }
  if (name==='capture'&&args.length===2) {
    const stat=statSync(a)
    if (!stat.isFile()||stat.size<32||stat.size>32+3*16384) throw RangeError('Capture extent')
    const {values,symbols,bits,seed,rateHz}=readCapture(readFileSync(a))
    const {bitErrors,ber,evm}=score(symbols,values.map(sliced),values)
    return {count:values.length,bits,seed,rateHz,zeroOffsetAdc:{bitErrors,ber,evm}}
  }
  if (name==='deembed'&&args.length===5) {
    const [measured,left,right]=args.slice(1,4).map(path=>readNetwork(read(path),2).sweep)
    const r=deembedFixtures(measured,left,right)
    const write=output(args[4])
    write('device.s2p',writeTouchstone(r.sweep,{precision:17}))
    write('diagnostics.json',json(r.diagnostics))
    return r.summary
  }
  throw Error(help)
}

try {
  const result=command(process.argv.slice(2))
  process.stdout.write(typeof result==='string'?result+'\n':json(result))
} catch(error) {
  console.error('LaneScope · '+error.message)
  process.exitCode=1
}
