import { createHash } from 'node:crypto'
import { readFileSync,writeFileSync,mkdirSync,existsSync,renameSync,appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { isMainThread,Worker,parentPort,workerData } from 'node:worker_threads'
import { CHANNELS,COLUMNS,draw,trial } from './experiment.mjs'

const chunk=128
const sha=data=>createHash('sha256').update(data).digest('hex')
const modules=['math','settings','symbols','feedback','channel','touchstone','mixed','physical','clock','hardware','equalizer','trellis','link']
function sources() {
  const files=[...modules.map(m=>'src/'+m+'.mjs'),'validation/paired/experiment.mjs','validation/paired/run.mjs']
  return Object.fromEntries(files.map(f=>[f,sha(readFileSync(f,'utf8').replaceAll('\r\n','\n'))]))
}
const stamp=()=>new Date().toISOString()

if (!isMainThread) {
  const {base,offset,stride,end}=workerData
  for (let i=offset;i<end;i+=stride) {
    const f=join(base,i+'.csv')
    if (existsSync(f)) continue
    const a=[],b=[]
    for (let j=0;j<chunk;j++) a.push(trial(i*chunk+j,0),trial(i*chunk+j,1))
    for (let j=chunk-1;j>=0;j--) b.push(trial(i*chunk+j,1),trial(i*chunk+j,0))
    const data=a.join('\n')+'\n'
    if (data!==b.reverse().join('\n')+'\n') throw Error('Paired replay mismatch at shard '+i)
    writeFileSync(f+'.part',data)
    renameSync(f+'.part',f)
    const completed={i,offset,utc:stamp(),sha256:sha(data)}
    appendFileSync(join(base,'journal-'+offset+'.jsonl'),JSON.stringify(completed)+'\n')
    parentPort.postMessage(completed)
  }
} else if (process.argv[2]==='smoke') {
  let n=0
  console.time('paired')
  for (const id of [0,27,68,99,127,8192,21934,CHANNELS-1]) {
    for (const replica of [0,1]) {
      const row=trial(id,replica)
      if (trial(id,replica)!==row) throw Error('Replay')
      if (!replica) console.log(row)
      n+=2
    }
  }
  console.log('trials',n)
  console.timeEnd('paired')
} else {
  const base=process.argv[2]
  const threads=Number(process.argv[3]??4)
  if (!base||!Number.isSafeInteger(threads)||threads<1||threads>12) throw Error('Use node validation/paired/run.mjs NEW_FOLDER [THREADS]')
  const end=CHANNELS/chunk
  for (let id=0;id<CHANNELS;id++) {
    draw(id,0)
    draw(id,1)
  }
  const config={channels:CHANNELS,chunk,threads,columns:COLUMNS,sha256:sources(),node:process.version}
  const manifest=join(base,'config.json')
  if (existsSync(manifest)) {
    const {utc,...old}=JSON.parse(readFileSync(manifest))
    if (JSON.stringify(old)!==JSON.stringify(config)) throw Error('Source or scheme changed')
  } else {
    mkdirSync(base)
    writeFileSync(manifest,JSON.stringify({utc:stamp(),...config},null,2)+'\n')
  }
  let done=0
  for (let i=0;i<end;i++) if (existsSync(join(base,i+'.csv'))) done++
  const jobs=Array.from({length:threads},(_,offset)=>new Promise((resolve,reject)=>{
    const w=new Worker(new URL(import.meta.url),{workerData:{base,offset,stride:threads,end}})
    w.on('message',x=>console.log(x.utc,++done,end,x.offset,x.i,x.sha256.slice(0,12)))
    w.on('error',reject)
    w.on('exit',code=>code===0?resolve():reject(Error('Exit '+code)))
  }))
  await Promise.all(jobs)
  if (JSON.stringify(sources())!==JSON.stringify(config.sha256)) throw Error('Source change')
  const checks=new Map()
  for (let t=0;t<threads;t++) {
    for (const line of readFileSync(join(base,'journal-'+t+'.jsonl'),'utf8').trim().split('\n')) {
      const {i,sha256}=JSON.parse(line)
      checks.set(i,sha256)
    }
  }
  let csv=COLUMNS.join(',')+'\n'
  for (let i=0;i<end;i++) {
    const text=readFileSync(join(base,i+'.csv'),'utf8')
    if (sha(text)!==checks.get(i)) throw Error('Shard integrity '+i)
    csv+=text
  }
  writeFileSync(join(base,'paired.csv.gz'),gzipSync(csv,{level:9}),{flag:'wx'})
  const record={...JSON.parse(readFileSync(manifest)),end:stamp(),trials:2*CHANNELS,replayed:2*CHANNELS,csvDigest:sha(csv)}
  writeFileSync(join(base,'record.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'})
  console.log(record.end,'complete',record.csvDigest)
}
