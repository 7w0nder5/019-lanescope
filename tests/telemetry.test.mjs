import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const read = name => readFileSync(new URL('../'+name,import.meta.url), 'utf8')
const evidence = JSON.parse(read('fpga/transport.json'))
const html = read('docs/telemetry.html')
const source = html.split('<script id="codec">')[1].split('</script>')[0]
const {replay,slicer,crc} = runInNewContext(source+'\n;({replay,slicer,crc})')

test('interactive UART counterexample reproduces exact injected bytes and incorrect Gray decision',()=>{
  const [example] = evidence.counts.insertion.counterexamples
  const {original,edited,seq} = replay('insert',true)
  assert.equal(Buffer.from(original).toString('hex'),example.original)
  assert.equal(Buffer.from(edited).toString('hex'),example.edited)
  assert.equal(crc(original),0)
  assert.equal(crc(edited.slice(0,24)),0)
  assert.deepEqual({...slicer(original)},{q:-499,gray:1,expected:1})
  assert.deepEqual({...slicer(edited)},{q:-6658,gray:1,expected:0})
  assert.deepEqual([...seq],[0,2,3])
  assert.deepEqual([...replay('insert',false).seq],[0,1,2,3])
})

test('lost, damaged or repeated diagnostic records have distinct observable outcomes',()=>{
  for(const enabled of [false,true]){
    assert.deepEqual([...replay('clean',enabled).seq],[0,1,2,3])
    for(const kind of ['delete','flip','lost'])assert.deepEqual([...replay(kind,enabled).seq],[0,2,3])
  }
  for(const item of Object.values(evidence.counts)){
    assert.equal(item.alteredAccepted,0)
    assert.equal(item.nextRecovered,item.trials)
    assert.ok(html.includes(item.trials.toLocaleString('en-US')))
  }
  assert.ok(html.includes(evidence.counts.insertion.identicalEdited.toLocaleString('en-US')))
})
