"""Drive the unmodified RTL with training and payload data from every link.
Python independently quantizes the fitted floating taps and ADC samples.
The mapping uses the bit positions declared in the SystemVerilog testbench.
"""
import argparse
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

parser = argparse.ArgumentParser()
parser.add_argument('--archives',type=Path)
parser.add_argument('--save',action='store_true')
args = parser.parse_args()
if args.save and not args.archives:
    parser.error('--save requires both external archives via --archives')
root = Path(__file__).resolve().parents[2]
iv = os.environ.get('LANESCOPE_IVERILOG') or shutil.which('iverilog')
vvp = os.environ.get('LANESCOPE_VVP') or shutil.which('vvp')
if not iv or not vvp:
    raise FileNotFoundError('Icarus Verilog and vvp are required')
os.environ['PATH'] = os.pathsep.join([str(Path(iv).parent),str(Path(vvp).parent),os.environ['PATH']])
source = 'validation/cosim/trace.mjs'
js = ['node',source]
module = 'lanescope_pam4_equalizer'
bench = module+'_tb'
rtl = ['rtl/'+name+'.sv' for name in [module,bench]]


def cases():
    for row in subprocess.check_output(js,cwd=root).splitlines():
        yield json.loads(row)
    if not args.archives:
        return
    folder = root/'validation/measurements'
    results = json.loads((folder/'results.json').read_bytes())
    replay = json.loads((folder/'replays.json').read_bytes())
    for key in ('board','cable'):
        src = results[key]
        path = args.archives/src['archive']
        assert sha256(path.read_bytes()).hexdigest() == src['sha256']
        with ZipFile(path) as archive:
            for row in replay['paths']:
                if row['source']!=key:
                    continue
                name = row['file']
                sample = json.loads(subprocess.check_output(
                    js+[name,json.dumps(replay['settings'][key])],input=archive.read(name),cwd=root))
                assert sample['meta']['fixed']==row['fixed']
                yield sample


def quantize(x,frac):
    mag = math.floor(abs(x)*(1<<frac)+.5)
    return max(-32768,min(32767,mag if x>=0 else -mag)) & 65535


def pack(memory,case):
    # Source obeys backpressure. A failed handshake retries the complete word.
    meta = case['meta']
    taps = sum(quantize(tap,14)<<(21+16*k) for k,tap in enumerate(case['coefficients']))
    assert len(case['coefficients'])==6
    assert len(case['samples'])==len(case['refs'])==meta['training']+meta['payload']
    memory.write('0'*30+'\n')
    cycle = 0
    observations = []
    for i,(x,gray) in enumerate(zip(case['samples'],case['refs'])):
        word = taps | (gray<<19) | (quantize(x,8)<<3) | 3
        while cycle%61 in (9,10,11) or cycle%157==37:
            memory.write(f'{word:030x}\n')
            cycle+=1
        memory.write(f'{word|4:030x}\n')
        observations.append(cycle+1)
        cycle+=1
    memory.write(f'{5:030x}\n')
    return cycle+2,observations


def check(case,words,observations):
    meta = case['meta']
    start = meta['training']
    bit_count = symbol_count = payload_errors = saturated = 0
    assert len(observations)==start+meta['payload']
    assert not (words[0]&2) and not (words[-1]&2)
    for i,cycle in enumerate(observations):
        word = words[cycle]
        assert word&3==3
        assert (word>>43)&0xffffffff==i+1
        gray = (word>>38)&3
        error = (gray^case['refs'][i]).bit_count()
        bit_count+=error
        symbol_count+=int(error!=0)
        assert (word>>107)&0xffffffff==bit_count
        assert (word>>75)&0xffffffff==symbol_count
        assert (word>>41)&3==error
        previous = observations[i-1] if i else 0
        for j in range(previous+1,cycle):
            assert words[j]&1==0 and words[j]>>1==words[previous]>>1
        if i<start:
            continue
        symbol = i-start
        signed = ((word>>2)&0xfffff)
        if signed>=1<<19:
            signed-=1<<20
        assert signed==case['q8'][symbol], (meta['name'],symbol,signed,case['q8'][symbol])
        assert gray==case['gray'][symbol]
        assert (word>>22)&0xffff==[(-768)&65535,(-256)&65535,768,256][gray]
        payload_errors+=error
        saturated+=word>>139
    assert payload_errors==meta['fixed'] and saturated==meta['saturations']
    return dict(**meta,cycles=len(words),stalls=len(words)-len(observations)-2,rtl=payload_errors)


def main(temp):
    frames = []
    total = 0
    inputs = temp/'inputs.mem'
    with inputs.open('w',encoding='ascii',newline='\n') as memory:
        for sample in cases():
            count,observations = pack(memory,sample)
            total+=count
            frames.append((sample,count,observations))
    print(len(frames),'links,',total,'cycles',flush=True)
    simulation = temp/'compare.vvp'
    subprocess.run([iv,'-g2012','-s',bench,f'-P{bench}.COUNT={total}','-o',simulation,*rtl],
                   cwd=root,check=True)
    raw = subprocess.check_output([vvp,simulation,'+VECTORS=inputs.mem'],cwd=temp)
    lines = raw.splitlines()
    values = [int(x,16) for x in lines if len(x)==35]
    assert len(values)==total
    details = []
    pos = 0
    for case,count,reads in frames:
        details.append(check(case,values[pos:pos+count],reads))
        pos+=count
    keys = ('cycles','training','payload','stalls','fixed','float','rtl','tapDifferences','saturations')
    totals = {k:sum(d[k] for d in details) for k in keys}
    version = subprocess.check_output([iv,'-V'],stderr=subprocess.DEVNULL).decode('utf8').splitlines()[0]
    files = [*rtl,source,'src/equalizer.mjs','src/hardware.mjs','src/presets.mjs','validation/cosim/verify.py']
    sources = {k:sha256((root/k).read_bytes().replace(b'\r\n',b'\n')).hexdigest() for k in files}
    return dict(engine=version,inputsSha256=sha256(inputs.read_bytes()).hexdigest(),
                sources=sources,mismatches=0,totals=totals,cases=details)


if not __debug__:
    raise RuntimeError('Assertions required')
with tempfile.TemporaryDirectory() as directory:
    data = main(Path(directory))
print(data['totals'])
if args.save:
    assert len(data['cases'])==64
    Path(__file__).with_name('summary.json').write_text(json.dumps(data,indent=2)+'\n',encoding='utf8',newline='\n')
