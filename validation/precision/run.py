"""Replay the full paired population through six Yosys CXXRTL elaborations."""
import argparse
from concurrent.futures import ProcessPoolExecutor
import ctypes
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path
import sys
import time
from build import FRACTIONS, LIB, ROOT, sha, sources
sys.path.insert(0,str(ROOT/'validation/population'))
import population as pop
import numpy as np

FOLDER = ROOT/'out/precision'
N = pop.CHANNELS*2
BATCH = 128
COLUMNS = ['frame','stalls']+[name+str(f) for f in FRACTIONS for name in ('errors','clipped','saturated')]
MODELS = []


def utc():
    return datetime.now(timezone.utc).isoformat()


def setup(folder,receiver):
    pop.load(receiver)
    vec = np.ctypeslib.ndpointer(dtype=np.float64,ndim=1,flags='C_CONTIGUOUS')
    out = np.ctypeslib.ndpointer(dtype=np.int32,ndim=1,flags='C_CONTIGUOUS')
    for f in FRACTIONS:
        model = ctypes.CDLL(str(folder/str(f)/('design'+LIB)))
        model.exercise.argtypes = [ctypes.c_uint32,vec,vec,vec,out]
        model.exercise.restype = ctypes.c_int
        MODELS.append(model)


def replay(frame):
    c,data,jitter = pop.inputs(frame//2,frame%2)
    tx = data['symbols']
    wave,*_ = pop.synthesize(c,data)
    adc,_ = pop.digitize(c,tx,jitter,wave)
    coefficients,_ = pop.weights(tx,adc,4,2)
    row = [frame,None]
    answer = np.empty(6,dtype=np.int32)
    for model,f in zip(MODELS,FRACTIONS,strict=True):
        result = model.exercise(frame,adc,tx,coefficients,answer)
        errors,clipped,saturated,stalls,accepted,fraction = answer.tolist()
        if result or fraction!=f or accepted!=pop.END-pop.START or row[1] not in (None,stalls):
            raise RuntimeError(dict(frame=frame,fraction=f,status=result,measures=answer.tolist()))
        row[1]=stalls
        row.extend([errors,clipped,saturated])
    return row


def block(bounds):
    return [replay(i) for i in range(*bounds)]


def fingerprint(receiver):
    build = json.loads((FOLDER/'build.json').read_bytes())
    if sources()!=build['sources'] or [x['fraction'] for x in build['designs']]!=FRACTIONS:
        raise ValueError('Build inputs')
    for design in build['designs']:
        base = FOLDER/str(design['fraction'])
        if sha(base/'design.cc')!=design['cc'] or sha(base/('design'+LIB))!=design['library']:
            raise ValueError('Generated design changed')
    return dict(build=build,receiver=sha(receiver),sources={**pop.input_hashes(),
                'validation/precision/run.py':sha(Path(__file__))})


def main(args):
    archive = ROOT/'validation/paired/paired.csv.gz'
    original = json.loads(archive.with_name('record.json').read_bytes())
    buf = gzip.decompress(archive.read_bytes())
    from hashlib import sha256
    if sha256(buf).hexdigest()!=original['csvDigest']:
        raise ValueError('Population digest')
    header,body = buf.split(b'\n',1)
    if header.decode().split(',')!=pop.NAMES:
        raise ValueError('Population columns')
    obs = np.fromstring(body.strip().replace(b'\n',b','),dtype=np.int64,sep=',').reshape(N,len(pop.NAMES))
    target = obs[:,[pop.NAMES.index('fixed'),pop.NAMES.index('limited')]]
    ref = COLUMNS.index('errors14')
    frames = args.frames
    receiver = args.receiver.resolve(strict=True)
    directory = args.output
    directory.mkdir(parents=True,exist_ok=False)
    record = fingerprint(receiver)
    record.update(utc=utc(),workers=args.workers,frames=frames,columns=COLUMNS,
                  csvDigest=original['csvDigest'],fractions=FRACTIONS)
    start = time.monotonic()
    work = [(k,min(frames,k+BATCH)) for k in range(0,frames,BATCH)]
    output = directory/'precision.csv.gz'
    h = sha256()
    with (directory/'run.log').open('x',encoding='utf8') as log, output.open('xb') as dest, \
            gzip.GzipFile(filename='',mode='wb',fileobj=dest,mtime=0) as db, \
            ProcessPoolExecutor(args.workers,initializer=setup,initargs=(FOLDER,receiver)) as pool:
        def emit(s):
            data = (s+'\n').encode('ascii')
            db.write(data)
            h.update(data)
        emit(','.join(COLUMNS))
        count = 0
        for batch in pool.map(block,work):
            for row in batch:
                if row[0]!=count or row[ref:ref+2]!=target[count].tolist():
                    raise ValueError((count,row,target[count].tolist()))
                emit(','.join(map(str,row)))
                count+=1
            if count%4096==0 or count==frames:
                line = f'{utc()} {count}/{frames} {count/(time.monotonic()-start):.3f} frames/s'
                print(line,file=log,flush=True)
                print(line,flush=True)
    if count!=frames or fingerprint(receiver)!={k:record[k] for k in ('build','receiver','sources')}:
        raise ValueError('Run provenance changed')
    record.update(end=utc(),seconds=time.monotonic()-start,outputSha256=h.hexdigest(),
                  archiveSha256=sha(output),numericDiscrepancies=0,rtlMismatches=0)
    (directory/'record.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf8',newline='\n')


if __name__=='__main__':
    p = argparse.ArgumentParser()
    p.add_argument('receiver',type=Path)
    p.add_argument('output',type=Path)
    p.add_argument('--workers',type=int,default=4)
    p.add_argument('--frames',type=int,default=N)
    a = p.parse_args()
    if not 1<=a.frames<=N or not 1<=a.workers<=8:
        p.error('Frames or workers outside supported range')
    main(a)
