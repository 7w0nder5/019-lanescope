import { readdirSync,writeFileSync } from 'node:fs'
const names=['README.md','README.en.md','package.json','.gitattributes','.gitignore','.github/workflows/verify.yml']
function add(folder) {
  for (const x of readdirSync(folder,{withFileTypes:true})) {
    const name=folder+'/'+x.name
    if (x.isDirectory()&&x.name==='__pycache__') continue
    if (x.isDirectory()) add(name)
    else if (x.isFile()&&/^[\w./-]+\.(png|mjs|css|html|py|sv|pcf|cpp|md|txt|json|jsonl|csv|csv\.gz)$/.test(name)) names.push(name)
    else throw Error('Review file '+name)
  }
}
for (const folder of ['docs','tests','validation','examples','tools','src','web','rtl','fpga']) add(folder)
const path='tools/distribution.txt'
if (!names.includes(path)) names.push(path)
writeFileSync(path,names.sort().join('\n')+'\n')
console.log(names.length,'files in inventory')
