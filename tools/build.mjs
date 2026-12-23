// Build independent named-module graphs for the UI and analysis worker.
// JSON is read only at build time. The offline page makes no requests.
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs'
import { records } from './records.mjs'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { Script } from 'node:vm'
const dev=process.argv.includes('--dev')
const file=name=>new URL('../'+name,import.meta.url)
const read=name=>readFileSync(file(name),'utf8').replaceAll('\r\n','\n')
function bundle(entry,worker) {
  const modules=new Map(),active=new Set()
  function load(path) {
    if (modules.has(path)) return modules.get(path)
    const allowed=/^(src|web)\/[\w-]+\.mjs$/.test(path)||path==='validation/paired/experiment.mjs'
    if (active.has(path)||!allowed) throw Error('Import graph '+path)
    active.add(path)
    const names=[]
    let source=read(path)
      .replace(/^import \{([\w$ ,]+)\} from '([\w./-]+)'$/gm,(_,args,part)=>{
        const mod=load(posix.join(posix.dirname(path),part))
        for (const token of args.split(',').map(x=>x.trim()))
          if (!mod.names.includes(token)) throw Error('Missing '+token+' in '+part)
        return 'const { '+args+' }='+mod.id
      })
      .replace(/^export ((?:async )?(?:function |class |const |let ))([\w$]+)/gm,(_,kind,name)=>{
        names.push(name)
        return kind+name
      })
    if (path==='web/evidence.mjs') source=source.replace('/*EVIDENCE*/{}',()=>JSON.stringify(records(dev)))
    if (path==='web/app.mjs') source=source.replace("/*WORKER*/''",()=>JSON.stringify(worker))
    if (/^(import|export)\b|<\/script/im.test(source)) throw Error('Unexpected syntax in '+path)
    const id='unit'+modules.size
    const code='const '+id+'=(()=>{\n'+source+'\nreturn {'+names.join(',')+'}\n})()\n'
    active.delete(path)
    modules.set(path,{id,code,names})
    return modules.get(path)
  }
  load(entry)
  const js="'use strict'\n"+Array.from(modules.values(),x=>x.code).join('\n')
  new Script(js)
  console.log(entry,modules.size,'modules',Buffer.byteLength(js),'bytes')
  return js
}
const worker=bundle('web/worker.mjs')
const app=bundle('web/app.mjs',worker)
const sha=createHash('sha256').update(app).digest('base64')
const html=read('web/index.html').replace('/*STYLE*/',()=>read('web/style.css'))
  .replace('__HASH__',sha).replace('/*APP*/',()=>app)
const path=dev?'out/':'docs/'
mkdirSync(file(path),{recursive:true})
writeFileSync(file(path+'index.html'),html)
console.log(path+'index.html',Buffer.byteLength(html),'bytes')
