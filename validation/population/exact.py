"""Check Viterbi path optimality using exact rational training and integer metrics."""
import argparse
from fractions import Fraction as F
from hashlib import sha256
import json
from math import lcm
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
LEVELS = (-3,-1,1,3)
GRAY = {-3:0,-1:1,1:3,3:2}


def fit(rows,labels,scale,ridge):
    # Columns 0..6 are odd ADC code centers in units of A/2^b.
    # Columns 7 and 8 are negated prior levels, without scale.
    n = len(rows)
    columns = list(zip(*rows))
    units = [scale]*7+[F(1),F(1)]
    system = []
    def inner(a,b):
        return sum(i*j for i,j in zip(a,b))
    for i,col in enumerate(columns):
        r = [inner(col,other)*units[i]*units[j]+(n*ridge if i==j else 0)
             for j,other in enumerate(columns)]
        system.append(r+[inner(col,labels)*units[i]])
    # Positive definite after applying the regularizer.
    for k,pivot in enumerate(system):
        assert pivot[k]>0
        inv = 1/pivot[k]
        system[k] = [v*inv for v in pivot]
        for i,row in enumerate(system):
            if i!=k:
                system[i] = [x-row[k]*y for x,y in zip(row,system[k])]
    coefficients = [row[-1]*units[i] for i,row in enumerate(system)]
    denominator = lcm(*(w.denominator for w in coefficients))
    return denominator,[int(w*denominator) for w in coefficients]


def exact_paths(info):
    c = info['config']
    levels = 2**c['bits']
    scale = F(c['fullScale'])/levels
    codes = [k*2+1-levels for k in info['codes']]
    labels = info['expected']
    first,stop,end = info['start'],info['stop'],info['end']
    def ffe(j):
        return codes[j-3:j+4][::-1]
    train = [ffe(j)+[-labels[j-1],-labels[j-2]] for j in range(first,stop-3)]
    d,w = fit(train,labels[first:stop-3],scale,F(c['ridge']))
    state = {tuple(labels[stop-2:stop]):0}
    trace = []
    for j in range(stop,end):
        x = sum(a*b for a,b in zip(ffe(j),w[:7]))
        updated,parents = {},{}
        for (a,b),cost in state.items():
            base = x-a*w[8]-b*w[7]
            for level in LEVELS:
                key = (b,level)
                value = cost+(base-d*level)**2
                if key not in updated or value<updated[key]:
                    updated[key]=value
                    parents[key]=[a]
                elif value==updated[key]:
                    parents[key].append(a)
        state = updated
        trace.append(parents)
    optimum = min(state.values())
    paths = [[a,b] for (a,b),cost in state.items() if cost==optimum]
    for parents in reversed(trace):
        paths = [[a]+p for p in paths for a in parents[tuple(p[:2])]]
        if len(paths)>4096:
            raise ValueError('Too many equal paths to enumerate')
    return [p[2:] for p in paths],F(optimum,d*d),codes,d,w


def window(info,a,b,codes,d,w):
    """Squared-distance gap A minus B. Exact until serialization."""
    diff = [i for i,(x,y) in enumerate(zip(a,b,strict=True)) if x!=y]
    start = info['stop']
    rows,acc = [],0
    for i in range(min(diff)-4,max(diff)+7):
        k = start+i
        x = sum(s*t for s,t in zip(codes[k-3:k+4][::-1],w[:7]))
        def prediction(p):
            return d*p[i]+w[7]*p[i-1]+w[8]*p[i-2]
        left,right = prediction(a),prediction(b)
        delta = (x-left)**2-(x-right)**2
        acc += delta
        rows.append(dict(i=i,tx=info['expected'][k],code=info['codes'][k],a=a[i],b=b[i],
                         observation=x/d,left=left/d,right=right/d,gap=delta/(d*d),
                         prefix=acc/(d*d),slope=2*(right-left)/d))
    if acc!=0:
        raise ValueError('Nonzero integer cost gap')
    return rows


def bit_errors(tx,path):
    return sum((GRAY[a]^GRAY[b]).bit_count() for a,b in zip(tx,path,strict=True))


def verify(index,replica):
    info = json.loads(subprocess.check_output(['node',str(HERE/'case.mjs'),str(index),str(replica)]))
    paths,score,codes,d,w = exact_paths(info)
    truth = info['expected'][info['stop']:info['end']]
    errors = [bit_errors(truth,p) for p in paths]
    changes = [dict(index=i,tx=x,levels=[p[i] for p in paths])
               for i,x in enumerate(truth) if len({p[i] for p in paths})>1]
    result = dict(channel=index,replica=replica,seed=info['config']['seed'],trainingRows=info['stop']-info['start']-3,
                payload=len(truth),optima=len(paths),bitErrors=errors,jsErrors=info['errors'],
                jsOptimal=info['decisions'] in paths,changes=changes,
                costNumerator=str(score.numerator),costDenominator=str(score.denominator))
    if (index,replica)==(50895,0):
        raw = (HERE/'trace.json').read_bytes()
        trace = json.loads(raw)
        if (trace['channel'],trace['replica'])!=(index,replica) or (
                info['codes']!=trace['codes'] or info['expected']!=trace['tx']):
            raise ValueError('Excitation or ADC mismatch')
        if info['decisions'] not in paths or trace['decisions'] not in paths:
            raise ValueError('Nonoptimal path')
        if len(paths)!=2 or sorted(errors)!=[1062,1064] or (
                errors[paths.index(trace['decisions'])]!=trace['errors'] or
                errors[paths.index(info['decisions'])]!=info['errors']):
            raise ValueError('Trace and exact bit counts disagree')
        result.update(independentErrors=trace['errors'],independentOptimal=True,
                      window=window(info,info['decisions'],trace['decisions'],codes,d,w),
                      sameCodes=len(info['codes']),sameSymbols=len(info['expected']),
                      traceSha256=sha256(raw).hexdigest())
    return result


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('id',type=int)
    parser.add_argument('replica',type=int)
    parser.add_argument('--save',action='store_true')
    parser.add_argument('--check',action='store_true')
    args = parser.parse_args()
    outcome = verify(args.id,args.replica)
    if args.check:
        if args.save or outcome!=json.loads((HERE/'exact.json').read_text()):
            raise ValueError('Exact record does not match this replay')
    print(json.dumps({k:v for k,v in outcome.items() if k not in ('costNumerator','costDenominator','window')},indent=2))
    if args.save:
        if (args.id,args.replica)!=(50895,0):
            raise ValueError('Only the documented trial writes a record')
        (HERE/'exact.json').write_text(json.dumps(outcome,indent=2)+'\n',encoding='utf8',newline='\n')
