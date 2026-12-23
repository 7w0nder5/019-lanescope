import { createHash } from 'node:crypto'
import { readFileSync,writeFileSync,appendFileSync,mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
const [binary,dir,d='18001',w='6',s='19000000']=process.argv.slice(2)
const seconds=Number(d),workers=Number(w),start=Number(s)
if(!dir||!binary||![seconds,workers,start].every(Number.isSafeInteger)||seconds<1||seconds>86400||workers<1||workers>16||start<0||start>1e12)throw Error('Usage: node validation/endurance.mjs BINARY NEW_DIR [SECONDS WORKERS FIRST]')
const sha=b=>createHash('sha256').update(b).digest('hex')
const digests=()=>Object.fromEntries(['validation/chain.cpp','validation/endurance.mjs'].map(f=>[f,sha(readFileSync(new URL('../'+f,import.meta.url),'utf8').replaceAll('\r\n','\n'))]))
const save=(file,data)=>writeFileSync(resolve(dir,file),JSON.stringify(data,null,2)+'\n',{flag:'wx'})
const stamp=()=>new Date().toISOString()
const config={seconds,workers,start,threshold:0.001,columns:['count','optimistic','benefit','approved','raw','ideal','ber','burst','tail'],sha256:digests(),binary:sha(readFileSync(binary)),utc:stamp(),node:process.version,platform:process.platform,arch:process.arch}
mkdirSync(dir)
save('config.json',config)
let last,marks=0
try {
  const child=spawn(resolve(binary),[d,w,s],{stdio:['ignore','pipe','inherit'],windowsHide:true})
  const closed=once(child,'close')
  for await (const line of createInterface({input:child.stdout})){
    const rec=JSON.parse(line)
    if(rec.seconds!==Math.min((marks+1)*60,seconds)||rec.workers.length!==workers||rec.elapsed+0.001<rec.seconds)throw Error('Clock or worker count')
    rec.utc=stamp()
    rec.count=rec.workers.reduce((v,x)=>v+x.count,0)
    if(!Number.isSafeInteger(rec.count)||rec.count<=(last?.count??0))throw Error('Progress')
    if(rec.seconds%60===0){
      appendFileSync(resolve(dir,'minutes.jsonl'),JSON.stringify(rec)+'\n')
      marks++
    }
    console.log(rec.utc,rec.seconds,rec.count,rec.cpu)
    last=rec
  }
  const [code]=await closed
  if(code!==0||marks!==Math.floor(seconds/60)||last?.seconds!==seconds)throw Error('Incomplete run '+code)
  if(JSON.stringify(digests())!==JSON.stringify(config.sha256)||sha(readFileSync(binary))!==config.binary)throw Error('Input files changed during run')
  save('result.json',{...last,marks})
}catch(error){save('failure.json',{utc:stamp(),marks,message:error.message});throw error}
