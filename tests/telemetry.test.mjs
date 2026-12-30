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

test('lost and damaged diagnostic records report a gap',()=>{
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

test('stream offsets and the decoder window distinguish all five recorded edits',()=>{
  for(const check of [false,true]){
    for(const [edit,next] of [['clean',48],['flip',48],['lost',24],['delete',47],['insert',49]]){
      const {original,edited,windowBytes,seq,offsets,total}=replay(edit,check)
      assert.equal(total,next+48)
      assert.equal(edited.length,next-24)
      assert.deepEqual([...offsets],seq.includes(1)?[0,24,next,next+24]:[0,next,next+24])
      if(edit==='lost'){
        assert.equal(windowBytes.length,0)
        continue
      }
      assert.equal(windowBytes.length,24)
      if(edit==='delete'){
        assert.equal(windowBytes.at(-1),0x4c)
        assert.deepEqual([...windowBytes.slice(0,23)],[...edited])
      }else assert.deepEqual([...windowBytes],[...edited.slice(0,24)])
      if(edit==='insert'){
        assert.equal(edited.at(24),original.at(23))
        assert.equal(edited.at(16),0xe5)
      }
      assert.equal(crc(windowBytes)===0,['clean','insert'].includes(edit))
    }
  }
})
