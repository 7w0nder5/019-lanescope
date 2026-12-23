"""Record the actual C++ traceback on the one discrepant trial.
Build a temporary copy with a side channel. The original solver stays intact.
"""
import argparse
import ctypes
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import population as pop

HERE = Path(__file__).resolve().parent
INDEX, REPLICA = 50895, 0


def instrument(folder):
    source = (HERE/'receiver.cpp').read_text(encoding='utf8')
    marker = '        ml+=wrong(actual,best%4);'
    before = 'bool sequence('
    if source.count(marker)!=1 or source.count(before)!=1:
        raise RuntimeError('Trace point not unique')
    source = source.replace(before,'int trace[end-payload];\n'+before).replace(
        marker,marker+'\n        trace[i]=2*(best%4)-3;')
    source += '\nABI int read_level(int i){return trace[i];}\n'
    tmp = folder/'observed.cpp'
    tmp.write_text(source,encoding='utf8')
    dll = folder/('observed.dll' if sys.platform=='win32' else 'observed.so')
    flags = ['-static'] if sys.platform=='win32' else ['-fPIC']
    subprocess.run(['g++','-std=c++17','-O3','-Wall','-Wextra','-Wpedantic','-shared',
                    *flags,str(tmp),'-o',str(dll)],check=True)
    return dll


def capture(path):
    pop.load(path)
    pop.LIB.read_level.argtypes = [ctypes.c_int]
    pop.LIB.read_level.restype = ctypes.c_int
    row = pop.run(INDEX,REPLICA)
    levels = [pop.LIB.read_level(i) for i in range(pop.END-pop.STOP)]
    c,data,jitter = pop.inputs(INDEX,REPLICA)
    wave,*_ = pop.synthesize(c,data)
    tx = data['symbols']
    adc,_ = pop.digitize(c,tx,jitter,wave)
    bins = 2**c['bits']
    codes = pop.np.rint(((adc/c['fullScale']+1)*bins-1)/2).astype(int).tolist()
    return dict(channel=INDEX,replica=REPLICA,errors=row[pop.NAMES.index('viterbi')],
                tx=tx.astype(int).tolist(),codes=codes,decisions=levels)


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--capture',type=Path)
    parser.add_argument('--save',action='store_true')
    args = parser.parse_args()
    if args.capture:
        print(json.dumps(capture(args.capture)))
    else:
        # The child releases the DLL before temporary files are cleaned up.
        with tempfile.TemporaryDirectory() as folder:
            path = instrument(Path(folder))
            data = json.loads(subprocess.check_output([sys.executable,__file__,'--capture',str(path)]))
        archive = json.loads((HERE/'summary.json').read_text())
        if archive['sources']!=pop.input_hashes():
            raise ValueError('Rebuild from the original receiver sources')
        if data['errors']!=archive['examples'][0]['independent']:
            raise ValueError('Native result differs from archived independent run')
        out = (json.dumps(data,separators=(',',':'))+'\n').encode()
        print(data['errors'],sha256(out).hexdigest())
        if args.save:
            (HERE/'trace.json').write_bytes(out)
