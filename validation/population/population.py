"""Independent replay of all nine paths, starting with integer channel IDs.

Every synthesis, fit and count is completed before reading the corresponding
archived observation. No waveform, training data, coefficients, decoder metrics
or row-level decisions cross over from the JavaScript implementation.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
import ctypes
from datetime import datetime, timezone
import gzip
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
import time
for key in ('OPENBLAS_NUM_THREADS','OMP_NUM_THREADS','MKL_NUM_THREADS'):
    os.environ[key] = '1'

import numpy as np
import scipy

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'validation/dsp'))
from verify import synthesize

CHANNELS = 131072
START, STOP, END, FRAME = 128, 640, 2688, 2816
NAMES = 'id replica seed milliDb clips adc linear dfe oracle nlms rls viterbi bcjr fixed longest limited'.split()
FACTORS = ['baud','length','boost','adcBits','jitter']
REG = .004
LIB = None


def stamp():
    return datetime.now(timezone.utc).isoformat()


def load(path):
    global LIB
    LIB = ctypes.CDLL(str(path))
    arr = np.ctypeslib.ndpointer(dtype=np.float64,ndim=1,flags='C_CONTIGUOUS')
    counts = np.ctypeslib.ndpointer(dtype=np.int32,ndim=1,flags='C_CONTIGUOUS')
    LIB.excite.argtypes = [ctypes.c_int,ctypes.c_int,*([arr]*5)]
    LIB.excite.restype = None
    LIB.count_errors.argtypes = [*([arr]*7),ctypes.c_double,counts]
    LIB.count_errors.restype = ctypes.c_int


def inputs(index, replica):
    u,tx,agg,noise,jitter = [np.empty(n) for n in [26,FRAME,FRAME,FRAME*16,FRAME]]
    LIB.excite(index,replica,u,tx,agg,noise,jitter)
    rate = [10.3125,20.,26.5625,53.125][index%4]
    c = dict(rate=rate, length=60+100*((index//4)%4)+int(100*u[0]),
             velocity=int(151+30*u[1]), impedance=45+10*u[2],
             rise=(.22+.34*u[3])*1000/rate, height=int(520+450*u[4]),
             pre=.09*u[5], post=.2*u[6], inner=.9+.2*u[7],
             loss=6+11*u[8], skin=1.4+3.2*u[9], via=.04+.34*u[10], bond=.08+.4*u[11],
             fault=int(12+77*u[12]), stepZ=-12+24*u[13], noise=2+8*u[14],
             coupling=-40+23*u[15], skew=-1+2*u[16],
             boost=(7 if index&16 else 0)+5*u[20], zero=.1+.2*u[21], bandwidth=.6+.5*u[22],
             bits=8 if index&32 else 5, fullScale=4+2*u[23], phase=-.055+.11*u[24])
    jitter *= .025+.04*u[17] if index&64 else .003+.019*u[17]
    jitter += (.01+.08*u[18])*np.sin(2*np.pi*((np.arange(FRAME)-START)*(.5+19.5*u[19])/1000+u[25]))
    return c,dict(symbols=tx,aggressor=agg,white=noise),jitter


def digitize(c,tx,jitter,wave):
    grid = np.arange(len(wave))
    instants = (np.arange(FRAME)+jitter)*16+1031.5
    offsets = np.arange(-32,33)
    obs = np.interp(instants[START:STOP]+offsets[:,None],grid,wave)
    label = tx[START:STOP]
    gain = (obs@label) / (obs**2).sum(axis=1)
    phase = np.argmin(np.square(gain[:,None]*obs-label).sum(axis=1))
    samples = np.interp(instants+offsets[phase]+16*c['phase'],grid,wave)*np.clip(gain[phase],-100,100)
    full,levels = c['fullScale'],2**c['bits']
    step = 2*full/levels
    code = np.clip(np.floor((samples+full)/step),0,levels-1)
    return (code+.5)*step-full, np.count_nonzero(abs(samples[STOP:END])>=full)


def weights(tx,adc,forward,feedback,decay=1.):
    # Solve forgetting-factor RLS as a single exponentially weighted batch,
    # including the decayed initial precision in the regularizer.
    delay = (forward-1)//2
    rows = np.arange(START,STOP-delay)
    n,k = len(rows),forward+feedback
    samples = adc[rows[:,None]+delay-np.arange(forward)]
    past = -tx[rows[:,None]-1-np.arange(feedback)]
    design = np.column_stack((samples,past))
    scale = decay**(np.arange(n-1,-1,-1)*.5)
    fit = np.vstack([design*scale[:,None],np.eye(k)*np.sqrt(n*REG*decay**n)])
    rhs = np.append(tx[rows]*scale,np.zeros(k))
    w = np.linalg.lstsq(fit,rhs,rcond=None)[0]
    return np.ascontiguousarray(w),np.mean((design@w-tx[rows])**2)


def run(index,replica):
    c,data,jitter = inputs(index,replica)
    tx = data['symbols']
    wave,_,_,magnitude = synthesize(c,data)
    adc,clips = digitize(c,tx,jitter,wave)
    linear,_ = weights(tx,adc,7,0)
    feedback,_ = weights(tx,adc,7,3)
    rls,_ = weights(tx,adc,7,3,.998)
    target,variance = weights(tx,adc,7,2)
    hw,_ = weights(tx,adc,4,2)
    errors = np.empty(11,dtype=np.int32)
    if LIB.count_errors(tx,adc,linear,feedback,rls,target,hw,max(1e-6,variance),errors)!=1:
        raise ArithmeticError(('degenerate posterior',index,replica))
    seed = 590000000+2*index+replica
    return [index,replica,seed,int(np.floor(.5-20000*np.log10(magnitude))),int(clips),*errors.tolist()]


def chunk(bounds):
    return [run(j//2,j%2) for j in range(*bounds)]


def input_hashes():
    files = ('validation/population/receiver.cpp','validation/population/population.py',
             'validation/dsp/verify.py')
    return {f:sha256((ROOT/f).read_bytes().replace(b'\r\n',b'\n')).hexdigest() for f in files}


def main(args):
    start,utc = time.monotonic(),stamp()
    hashes = input_hashes()
    archive = ROOT/'validation/paired/paired.csv.gz'
    expected = json.loads(archive.with_name('record.json').read_text())
    buf = gzip.decompress(archive.read_bytes())
    digest = sha256(buf).hexdigest()
    if digest!=expected['csvDigest'] or NAMES!=expected['columns']:
        raise ValueError('Archive fingerprint or column labels')
    header,body = buf.split(b'\n',1)
    if header.decode().split(',')!=NAMES:
        raise ValueError('CSV header')
    reference = np.fromstring(body.strip().replace(b'\n',b','),dtype=np.int64,sep=',').reshape(-1,len(NAMES))
    if len(reference)!=CHANNELS*2:
        raise ValueError('Frame count')
    n = args.frames
    rows = np.empty((n,len(NAMES)),dtype=np.int64)
    rebuilt = sha256(header+b'\n')
    path = args.library.resolve(strict=True)
    stride = 128
    print(utc,'requested',n,'frames,',args.workers,'workers',flush=True)
    work = [(i,min(n,i+stride)) for i in range(0,n,stride)]
    count = 0
    mismatches = 0
    with ProcessPoolExecutor(args.workers,initializer=load,initargs=(path,)) as pool:
        for block in pool.map(chunk,work):
            end = count+len(block)
            rows[count:end] = block
            for j,data in enumerate(block):
                rebuilt.update((','.join(str(x) for x in data)+'\n').encode())
            mismatches+=np.count_nonzero(rows[count:end]!=reference[count:end])
            count = end
            if count%4096==0 or count==n:
                print(stamp(),count,'mismatched fields',int(mismatches),flush=True)
    if input_hashes()!=hashes:
        raise ValueError('Source files changed during verification')
    delta = rows-reference[:n]
    r,k = np.nonzero(delta)
    summary = dict(utc=utc,end=stamp(),seconds=time.monotonic()-start,frames=n,workers=args.workers,
                   python=sys.version.split()[0],numpy=np.__version__,scipy=scipy.__version__,
                   sources=hashes,archiveCsvSha256=digest,reconstructedCsvSha256=rebuilt.hexdigest(),
                   fields=int(rows.size),mismatches=len(k),differentRows=len(np.unique(r)),
                   differences=dict(zip(NAMES,np.count_nonzero(delta,axis=0).tolist())),
                   sums=dict(zip(NAMES,rows.sum(axis=0).tolist())),
                   examples=[dict(frame=int(i),field=NAMES[j],original=int(reference[i,j]),
                                  independent=int(rows[i,j])) for i,j in zip(r[:20],k[:20])])
    if args.output:
        with args.output.open('x',encoding='utf8',newline='\n') as dest:
            dest.write(json.dumps(summary,indent=2)+'\n')
    print(json.dumps(summary),flush=True)
    if mismatches or (n==CHANNELS*2 and digest!=rebuilt.hexdigest()):
        raise ValueError('Differences found, inspect the summary')


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('library',type=Path)
    parser.add_argument('--workers',type=int,default=4)
    parser.add_argument('--frames',type=int,default=2*CHANNELS)
    parser.add_argument('--output',type=Path)
    options = parser.parse_args()
    if not 1<=options.workers<=8 or not 1<=options.frames<=2*CHANNELS:
        parser.error('Invalid worker count or trial count')
    main(options)
