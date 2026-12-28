import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync } from 'node:fs'
import { simulate } from '../src/link.mjs'
import { artifact,fullSummary,readCapture,adcCapture,TRACE_HEADERS } from '../src/exchange.mjs'
import { readNetwork } from '../src/mixed.mjs'
import { PRESETS } from '../src/presets.mjs'
import { readProject } from '../src/settings.mjs'
import { createEngine } from '../web/engine.mjs'

const link=simulate()
test('calibration export matches CLI split and cannot leak into another instrument',()=>{
  const engine=createEngine()
  for(const seed of [19019,19020]){
    const config={...link.config,seed}
    const req={id:'calibration',lang:'zh',config}
    const result=engine.run(req).summary
    const cli=fullSummary(simulate(config))
    assert.deepEqual(result.calibration,cli.calibration)
    assert.equal(result.bcjr.brier,cli.bcjr.brier)
    assert.ok(!('calibration' in engine.run({...req,id:'sequence'}).summary))
  }
})
const raw=adcCapture(link)
const run=(...args)=>spawnSync(process.execPath,['tools/lab.mjs',...args],{encoding:'utf8'})
function command(...args) {
  const {stdout,stderr,status}=run(...args)
  assert.equal(status,0,stderr)
  return JSON.parse(stdout)
}
test('LSC1 roundtrip includes only payload, at the requested byte offset',()=>{
  const view=new Uint8Array(raw.length+7)
  view.set(raw,5)
  const copy=readCapture(view.subarray(5,5+raw.length))
  const {data,clock,config}=link
  assert.equal(copy.seed,config.seed)
  assert.equal(copy.rateHz,config.rate*1e9)
  assert.equal(copy.bits,config.bits)
  assert.equal(copy.fullScale,config.fullScale)
  for (let i=0;i<config.count;i++) {
    const j=data.payloadStart+i
    assert.equal(copy.symbols[i],data.symbols[j])
    assert.equal(copy.codes[i],clock.codes[j])
    assert.ok(Math.abs(copy.values[i]-clock.values[j])<2e-15)
  }
})
test('LSC1 rejects corrupt magic, length, width, rate, range, ADC and references',()=>{
  for (const [offset,value] of [[0,0],[4,0],[8,13],[16,NaN],[24,0],[32,65535],[raw.length-1,0]]) {
    const bytes=raw.slice()
    const data=new DataView(bytes.buffer)
    if (offset===16||offset===24) data.setFloat64(offset,value,true)
    else if (offset<32) data.setUint32(offset,value,true)
    else if (offset===32) data.setUint16(offset,value,true)
    else data.setInt8(offset,value)
    assert.throws(()=>readCapture(bytes),RangeError)
  }
  assert.throws(()=>readCapture(raw.subarray(0,31)))
  assert.throws(()=>readCapture(raw.subarray(0,-1)))
  assert.throws(()=>readCapture(raw.buffer))
})
test('data export preserves Gray error flags for every symbol',()=>{
  const lines=artifact(link,'wire').data.trimEnd().split('\r\n')
  assert.deepEqual(lines.shift().split(','),TRACE_HEADERS)
  assert.equal(lines.length,link.config.count)
  let errors=0
  for (const [i,line] of lines.entries()) {
    const row=Object.fromEntries(line.split(',').map((v,k)=>[TRACE_HEADERS[k],Number(v)]))
    assert.equal(row.symbol,i)
    assert.equal(row.tx,link.rx.expected[i])
    assert.equal(row.msb_error,(row.tx_gray^row.gray)>>1)
    assert.equal(row.lsb_error,(row.tx_gray^row.gray)&1)
    errors+=row.msb_error+row.lsb_error
  }
  assert.equal(errors,link.rx.dfe.bitErrors)
  assert.throws(()=>artifact(link,'missing'))
})
test('importing an invalid network does not replace cached physical samples',()=>{
  const engine=createEngine({})
  const text=artifact(link,'sweep').data
  const req={id:'eye',lang:'en',config:link.config}
  const a=engine.run({...req,source:{ports:2,text}})
  const original=engine.link()
  assert.equal(a.points,readNetwork(text,2).sweep.s.length)
  assert.ok(a.summary.measured)
  assert.throws(()=>engine.run({...req,source:{ports:2,text:'invalid'}}))
  assert.equal(engine.link(),original)
  assert.deepEqual(engine.run(req).summary,a.summary)
  assert.equal(engine.run({...req,source:null}).summary.measured,false)
})
test('CLI export, readback, project replay and measured network input',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lanescope-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const folder=join(dir,'output')
  const file=name=>join(folder,name)
  const a=command('run','backplane','--out',folder)
  assert.deepEqual(a,fullSummary(link))
  assert.deepEqual(readdirSync(folder).sort(),['capture.lsc','project.json','summary.json','sweep.s2p','taps.json','wire.csv'])
  assert.deepEqual(readProject(readFileSync(file('project.json'),'utf8')),link.config)
  assert.deepEqual(JSON.parse(readFileSync(file('summary.json'))),a)
  assert.deepEqual(command('run',file('project.json')),a)
  assert.equal(command('capture',file('capture.lsc')).zeroOffsetAdc.bitErrors,a.adc.bitErrors)
  assert.equal(command('run','backplane','--s2p',file('sweep.s2p')).measured,true)
  assert.equal(run('run','backplane','--out',folder).status,1)
  assert.deepEqual(new Uint8Array(readFileSync(file('capture.lsc'))),raw)
})
test('CLI de-embeds two matched attenuators and preserves the common frequency grid',t=>{
  const folder=mkdtempSync(join(tmpdir(),'lanescope-grid-'))
  t.after(()=>rmSync(folder,{recursive:true,force:true}))
  const make=(id,gain)=>{
    const file=join(folder,id+'.s2p')
    const rows=Array.from({length:24},(_,k)=>[k,0,0,gain,0,gain,0,0,0].join(' '))
    writeFileSync(file,['# GHz S RI R 50',...rows,''].join('\n'))
    return file
  }
  const dest=join(folder,'device')
  const stats=command('deembed',make('total',.4*.8*.5),make('left',.8),make('right',.5),dest)
  assert.equal(stats.validPoints,24)
  assert.equal(stats.singularPoints,0)
  const {sweep}=readNetwork(readFileSync(join(dest,'device.s2p'),'utf8'),2)
  assert.equal(sweep.frequenciesHz.at(-1),23e9)
  assert.ok(sweep.s.every(row=>Math.abs(row[1][0]-.4)<1e-14))
  assert.equal(JSON.parse(readFileSync(join(dest,'diagnostics.json'))).length,24)
})
test('CLI exposes every preset and the documented feedback example',()=>{
  assert.deepEqual(run('list').stdout.trimEnd().split('\n').map(r=>r.split('\t')[0]),PRESETS.map(p=>p.id))
  const {ber,ideal}=command('model','11949')
  assert.ok(ideal<1e-3&&ber>1e-3)
})
test('archived experiment address reproduces the DFE and both sequence receivers',()=>{
  const result=command('trial','131071','1')
  const link=simulate(result.config)
  const metrics=fullSummary(link)
  for (const id of ['adc','dfe','bcjr','viterbi']) assert.equal(result.record[id],metrics[id].bitErrors)
  assert.equal(result.record.fixed,metrics.hardware.bitErrors)
  assert.equal(result.record.seed,590262143)
  for (const pair of [['131072','0'],['-1','0'],['0','2']]) assert.equal(run('trial',...pair).status,1)
})
test('CLI rejects preset collisions and out-of-range captures before reading the payload',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'lanescope-collision-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const local=(...args)=>spawnSync(process.execPath,[resolve('tools/lab.mjs'),...args],{encoding:'utf8',cwd})
  writeFileSync(join(cwd,'backplane'),readFileSync('examples/jump.json'))
  const collision=local('run','backplane')
  assert.equal(collision.status,1)
  assert.match(collision.stderr,/Ambiguous project/)
  assert.equal(JSON.parse(local('run','./backplane').stdout).config.length,65)
  writeFileSync(join(cwd,'large.lsc'),new Uint8Array(32+3*16384+1))
  const large=local('capture','large.lsc')
  assert.equal(large.status,1)
  assert.match(large.stderr,/Capture extent/)
})
test('CLI rejects ambiguous inputs and invalid numeric seeds',()=>{
  for (const args of [
    ['run','backplane','--s4p','input.s4p'],
    ['run','backplane','--s2p','a','--s4p','b'],
    ['run','backplane','--tune','--tune'],
    ['run','backplane','--s4p','a','--order','other'],
    ['run','backplane','--out'],['model','-1'],['model','1.5'],['model','9007199254740992']
  ]) assert.equal(run(...args).status,1)
})
