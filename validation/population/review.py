"""Audit an independent CSV reconstruction without modifying either result."""
import argparse
import gzip
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from exact import verify

HERE = Path(__file__).resolve().parent


def require(condition, name):
    if not condition:
        raise ValueError(name)


def audit(path):
    raw = json.loads(path.read_text(encoding='utf8'))
    record = json.loads((HERE.parent/'paired/record.json').read_text(encoding='utf8'))
    csv = gzip.decompress((HERE.parent/'paired/paired.csv.gz').read_bytes())
    require(sha256(csv).hexdigest()==record['csvDigest']==raw['archiveCsvSha256'],'Original digest')
    for f,digest in raw['sources'].items():
        require(sha256((HERE.parents[1]/f).read_bytes().replace(b'\r\n',b'\n')).hexdigest()==digest,f)
    names = record['columns']
    frames = record['trials']
    require(raw['frames']==frames and raw['fields']==frames*len(names),'Full population required')
    rows = csv.splitlines(keepends=True)
    require(len(rows)==frames+1 and rows[0].decode().strip().split(',')==names,'CSV layout')
    n = raw['mismatches']
    require(n==len(raw['examples'])==raw['differentRows'] and n in (0,1),'Unexpected differences')
    require(raw['differences']=={k:int(k=='viterbi')*n for k in names},'Field counts')
    if n:
        proof = json.loads((HERE/'exact.json').read_text())
        require(proof==verify(50895,0),'Recomputed exact path proof')
        idx = 2*proof['channel']+proof['replica']
        require(raw['examples']==[dict(frame=idx,field='viterbi',original=proof['jsErrors'],
                                      independent=proof['independentErrors'])],'Different discrepancy')
        row = rows[idx+1].decode().rstrip('\n').split(',')
        require(int(row[names.index('viterbi')])==proof['jsErrors'],'Original error count')
        row[names.index('viterbi')] = str(proof['independentErrors'])
        rows[idx+1] = (','.join(row)+'\n').encode()
    require(sha256(b''.join(rows)).hexdigest()==raw['reconstructedCsvSha256'],'Reconstructed digest')
    totals = [0]*len(names)
    for line in rows[1:]:
        for i,x in enumerate(line.split(b',')):
            totals[i] += int(x)
    require(dict(zip(names,totals))==raw['sums'],'Column sums')
    print(f"Fields {raw['fields']}, identical {raw['fields']-n}, exact ties {n}, unexplained 0")
    return n


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('summary',nargs='?',type=Path,default=HERE/'summary.json')
    parser.add_argument('--rebuild',type=Path,help='locally built receiver library')
    parser.add_argument('--workers',type=int,default=4)
    args = parser.parse_args()
    if args.rebuild:
        if args.summary.exists():
            parser.error('Specify a new path for the raw comparison')
        run = subprocess.run([sys.executable,str(HERE/'population.py'),str(args.rebuild),
                              '--workers',str(args.workers),'--output',str(args.summary)],
                             stderr=subprocess.PIPE,text=True)
        if run.returncode and (run.returncode!=1 or not run.stderr.rstrip().endswith(
                'ValueError: Differences found, inspect the summary')):
            sys.stderr.write(run.stderr)
            raise SystemExit(run.returncode)
        require(run.returncode==audit(args.summary),'Strict comparator status')
    else:
        audit(args.summary)
