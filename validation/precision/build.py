"""Build CXXRTL models from the same top with six coefficient formats."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
TOP = 'lanescope_pam4_equalizer'
RTL = 'rtl/'+TOP+'.sv'
DRIVER = 'validation/precision/driver.cpp'
FRACTIONS = [8,10,12,13,14,15]
LIB = '.dll' if sys.platform=='win32' else '.so'
FLAGS = ['-std=c++17','-O3','-Wall','-shared','-static' if sys.platform=='win32' else '-fPIC']


def sha(path):
    return sha256(path.read_bytes()).hexdigest()


def sources():
    return {f:sha(ROOT/f) for f in [RTL,DRIVER,'validation/precision/build.py']}


def make(folder,n,ys,headers):
    path = folder/str(n)
    path.mkdir(parents=True,exist_ok=True)
    cc = (path/'design.cc').relative_to(ROOT).as_posix()
    settings = '' if n==14 else f'chparam -set COEFF_FRAC {n} {TOP}; '
    script = f'read_verilog -sv {RTL}; {settings}prep -top {TOP}; write_cxxrtl {cc}'
    subprocess.run([ys,'-q','-p',script],cwd=ROOT,check=True)
    dll = path/('design'+LIB)
    subprocess.run(['g++',*FLAGS,f'-DFRACTION={n}','-I',str(headers),'-I',str(path.relative_to(ROOT)),
                    DRIVER,'-o',str(dll.relative_to(ROOT))],cwd=ROOT,check=True)
    print(n,sha(ROOT/cc),flush=True)
    return dict(fraction=n,script=script,cc=sha(ROOT/cc),library=sha(dll))


if __name__=='__main__':
    p = argparse.ArgumentParser()
    p.add_argument('headers',type=Path)
    p.add_argument('--yosys',default='yosys')
    a = p.parse_args()
    headers = a.headers.resolve(strict=True)
    folder = ROOT/'out/precision'
    manifest = folder/'build.json'
    if manifest.exists():
        p.error('Use a clean build directory')
    inputs = sources()
    with ThreadPoolExecutor(2) as pool:
        designs = list(pool.map(lambda f:make(folder,f,a.yosys,headers),FRACTIONS))
    if sources()!=inputs:
        raise RuntimeError('Changed build inputs')
    data = dict(sources=inputs,flags=FLAGS,designs=designs,runtime=sha(headers/'cxxrtl/cxxrtl.h'),
                yosys=subprocess.check_output([a.yosys,'-V'],text=True).strip(),
                gcc=subprocess.check_output(['g++','-dumpfullversion'],text=True).strip())
    manifest.write_text(json.dumps(data,indent=2)+'\n',encoding='utf8',newline='\n')
