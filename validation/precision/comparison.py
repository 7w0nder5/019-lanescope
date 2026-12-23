"""Post-hoc matched comparisons of the selected format on held-out channels."""
import argparse
import csv
from hashlib import sha256
import io
import json
import gzip
import math
from pathlib import Path
from statistics import variance

HERE = Path(__file__).resolve().parent


def compare():
    summary = json.loads((HERE/'summary.json').read_bytes())
    f = str(summary['selected'])
    raw = gzip.decompress((HERE/'precision.csv.gz').read_bytes())
    if sha256(raw).hexdigest()!=summary['sha256']:
        raise ValueError('Precision data mismatch')
    rows = csv.DictReader(io.StringIO(raw.decode('ascii')))
    n = summary['holdout']['frames']
    total = summary['all']['frames']
    sets = {str(item['fraction']):[[] for _ in range(128)] for item in summary['holdout']['rows']}
    split = [dict(frames=0,difference=0) for _ in range(2)]
    for i,r in enumerate(rows):
        if int(r['frame'])!=i:
            raise ValueError('Out of order')
        if i<total-n:
            continue
        delta = {g:int(r['errors'+f])-int(r['errors'+g]) for g in sets}
        cell = split[int(r['clipped14'])>0]
        cell['frames'] += 1
        cell['difference'] += delta['14']
        if i%2==0:
            one = delta
        else:
            for g,errors in sets.items():
                errors[i//2%128].append(one[g]+delta[g])
    result = {}
    for g,errors in sets.items():
        if any(len(group)!=n//256 for group in errors):
            raise ValueError('Unbalanced channels')
        change = sum(sum(group) for group in errors)
        diff = change/(4096*n)
        se = math.sqrt(sum(variance(group)/len(group) for group in errors))/(128*8192)
        result[g] = dict(difference=change,delta=diff,lo=diff-1.95996398454*se,hi=diff+1.95996398454*se)
    selected = next(r for r in summary['holdout']['rows'] if r['fraction']==int(f))
    for key in ('delta','lo','hi'):
        if abs(result['14'][key]-selected[key])>1e-15:
            raise ValueError('Independent holdout interval')
    return dict(selected=int(f),versus=result,noClips14=split[0],clipped14=split[1])


if __name__=='__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--save',action='store_true')
    a = p.parse_args()
    target = HERE/'comparison.json'
    result = compare()
    if a.save:
        target.write_text(json.dumps(result,indent=2)+'\n',encoding='utf8',newline='\n')
    elif result!=json.loads(target.read_bytes()):
        raise ValueError('Comparison record')
    print(result)
