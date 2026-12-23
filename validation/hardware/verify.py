"""Independent PAM4 reference, RTL co-simulation, formal proof, and synthesis."""
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import json, os, re, shutil, subprocess, sys, tempfile, time

ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'validation'/'hardware'
CYCLES=32768
SEED=19019
COUNT_MAX=(1<<32)-1
OUTPUT_MIN=-(1<<17)
OUTPUT_MAX=(1<<17)-1

def resolve_tool(variable,name):
    override=os.environ.get(variable)
    if override:
        path=Path(override).expanduser()
        if not path.is_file():
            raise FileNotFoundError(f'{variable} does not name a file: {override}')
        return path.resolve()
    found=shutil.which(name)
    if found:
        return Path(found).resolve()
    raise FileNotFoundError(f'Cannot resolve {name}; set {variable} or add {name} to PATH')

IVERILOG=resolve_tool('LANESCOPE_IVERILOG','iverilog')
VVP=resolve_tool('LANESCOPE_VVP','vvp')
YOSYS=resolve_tool('LANESCOPE_YOSYS','yowasp-yosys')

def run(args,environment=None):
    result=subprocess.run([str(arg) for arg in args],cwd=ROOT,text=True,capture_output=True,env=environment)
    text=result.stdout+result.stderr
    if result.returncode:
        raise RuntimeError(f'Command failed ({result.returncode}): {[Path(str(a)).name for a in args]}\n{text}')
    return text

def digest(relative):
    return sha256((ROOT/relative).read_bytes().replace(b'\r\n',b'\n')).hexdigest()

def signed_bits(value,width):
    return value if value>=0 else value+(1<<width)

def round_away(numerator,shift=14):
    scale=1<<shift
    value=(abs(numerator)+scale//2)//scale
    return -value if numerator<0 else value

def level(gray):
    return [-768,-256,768,256][gray]

def slice_pam4(value):
    if value<-512:return -768,0
    if value<0:return -256,1
    if value<512:return 256,3
    return 768,2

def count_add(value,increment):
    return min(COUNT_MAX,value+increment)

def zero_output(state):
    return dict(equalizedQ8=0,levelQ8=0,gray=0,symbolError=False,bitErrors=0,
        acceptedCount=state['acceptedCount'],symbolErrorCount=state['symbolErrorCount'],
        bitErrorCount=state['bitErrorCount'],arithmeticSaturated=False)

def initial_state():
    state=dict(sampleHistory=[0,0,0],decisionHistory=[0,0],acceptedCount=0,
        symbolErrorCount=0,bitErrorCount=0,outValid=False)
    state['output']=zero_output(state)
    return state

def step(state,frame):
    in_ready=not state['outValid'] or frame['outReady']
    consumed=frame['rstN'] and state['outValid'] and frame['outReady']
    if not frame['rstN']:
        state=initial_state()
        return state,dict(inReady=in_ready,accepted=False,consumed=False,outValid=False,**state['output'])
    if not in_ready:
        return state,dict(inReady=False,accepted=False,consumed=False,outValid=True,**state['output'])
    if not frame['inValid']:
        output=zero_output(state)
        state={**state,'outValid':False,'output':output}
        return state,dict(inReady=True,accepted=False,consumed=consumed,outValid=False,**output)
    samples=[frame['sampleQ8'],*state['sampleHistory']]
    numerator=sum(a*b for a,b in zip(samples,frame['ffeTapsQ14']))
    numerator-=sum(a*b for a,b in zip(state['decisionHistory'],frame['dfeTapsQ14']))
    rounded=round_away(numerator)
    equalized=max(OUTPUT_MIN,min(OUTPUT_MAX,rounded))
    selected,gray=slice_pam4(equalized)
    symbol_error=gray!=frame['referenceGray']
    difference=gray^frame['referenceGray']
    bit_errors=(difference&1)+((difference>>1)&1)
    counts=dict(acceptedCount=count_add(state['acceptedCount'],1),
        symbolErrorCount=count_add(state['symbolErrorCount'],int(symbol_error)),
        bitErrorCount=count_add(state['bitErrorCount'],bit_errors))
    output=dict(equalizedQ8=equalized,levelQ8=selected,gray=gray,symbolError=symbol_error,
        bitErrors=bit_errors,**counts,arithmeticSaturated=rounded<OUTPUT_MIN or rounded>OUTPUT_MAX)
    state=dict(sampleHistory=[frame['sampleQ8'],*state['sampleHistory'][:2]],
        decisionHistory=[selected,state['decisionHistory'][0]],**counts,outValid=True,output=output)
    return state,dict(inReady=True,accepted=True,consumed=consumed,outValid=True,**output)

def pack_output(ports):
    value=int(ports['inReady'])|(int(ports['outValid'])<<1)
    value|=signed_bits(ports['equalizedQ8'],20)<<2
    value|=signed_bits(ports['levelQ8'],16)<<22
    value|=ports['gray']<<38
    value|=int(ports['symbolError'])<<40
    value|=ports['bitErrors']<<41
    value|=ports['acceptedCount']<<43
    value|=ports['symbolErrorCount']<<75
    value|=ports['bitErrorCount']<<107
    value|=int(ports['arithmeticSaturated'])<<139
    return f'{value:035x}'

def version_line(text,pattern,label):
    match=re.search(pattern,text,re.MULTILINE)
    if not match:raise AssertionError(f'Cannot parse {label} version')
    return match.group(0)

def yosys_version(text):
    match=re.search(r'^Yosys ([^ ]+) \(git sha1 ([0-9a-f]+),',text,re.MULTILINE)
    if not match:raise AssertionError('Cannot parse Yosys version')
    return f'Yosys {match.group(1)} (git sha1 {match.group(2)})'

def utc():return datetime.now(timezone.utc).isoformat()

started=utc(); before=time.perf_counter()
environment=os.environ.copy()
environment['PATH']=os.pathsep.join(dict.fromkeys([str(IVERILOG.parent),str(VVP.parent),str(YOSYS.parent),environment.get('PATH','')]))
vectors=json.loads(run(['node','validation/hardware/vectors.mjs',CYCLES,SEED],environment))
state=initial_state(); python_outputs=[]
for frame in vectors['frames']:
    state,ports=step(state,frame)
    python_outputs.append(pack_output(ports))
python_mismatch=sum(a!=b for a,b in zip(python_outputs,vectors['packedOutputs']))

with tempfile.TemporaryDirectory(prefix='lanescope-hardware-') as temporary_name:
    temporary=Path(temporary_name)
    vector_memory=temporary/'vectors.mem'
    vector_memory.write_text('\n'.join(vectors['packedInputs'])+'\n',encoding='ascii')
    simulation=temporary/'lanescope_pam4_equalizer.vvp'
    run([IVERILOG,'-g2012','-s','lanescope_pam4_equalizer_tb',
        f'-Planescope_pam4_equalizer_tb.COUNT={CYCLES}','-o',simulation,
        'rtl/lanescope_pam4_equalizer.sv','rtl/lanescope_pam4_equalizer_tb.sv'],environment)
    simulation_text=run([VVP,simulation,f'+VECTORS={vector_memory}'],environment)
    rtl_outputs=[line.lower() for line in simulation_text.splitlines() if re.fullmatch(r'[0-9a-fA-F]{35}',line)]
    rtl_mismatch=sum(a!=b for a,b in zip(rtl_outputs,vectors['packedOutputs']))+abs(len(rtl_outputs)-CYCLES)
    cache=temporary/'cache';cache.mkdir()
    environment['YOWASP_CACHE_DIR']=str(cache)
    prefix=('read_verilog -formal -sv rtl/lanescope_pam4_equalizer.sv '
        'rtl/lanescope_pam4_equalizer_formal.sv; '
        'prep -top lanescope_pam4_equalizer_formal -flatten; opt; check -assert; ')
    bounded=run([YOSYS,'-p',prefix+'sat -verify -prove mismatch 0 -seq 8 -set-init-zero'],environment)
    bounded_passed='SAT proof finished - no model found: SUCCESS!' in bounded
    induction=run([YOSYS,'-p',prefix+'sat -verify -tempinduct -maxsteps 16 -prove mismatch 0 -seq 3 -set-init-zero'],environment)
    induction_passed='Induction step proven: SUCCESS!' in induction
    synthesis=run([YOSYS,'-p','read_verilog -sv rtl/lanescope_pam4_equalizer.sv; '
        'synth -top lanescope_pam4_equalizer; check -assert'],environment)
    synthesis_passed='ERROR:' not in synthesis

if vectors['accepted']<16384 or not vectors['stalled'] or vectors['resets']<2 or not vectors['saturations']:
    raise AssertionError('Vector coverage requirements were not met')
if python_mismatch or rtl_mismatch or not bounded_passed or not induction_passed or not synthesis_passed:
    raise AssertionError(dict(pythonMismatch=python_mismatch,rtlMismatch=rtl_mismatch,
        bounded=bounded_passed,induction=induction_passed,synthesis=synthesis_passed))

sources=['src/hardware.mjs','tests/hardware.test.mjs','rtl/lanescope_pam4_equalizer.sv',
    'rtl/lanescope_pam4_equalizer_tb.sv','rtl/lanescope_pam4_equalizer_formal.sv',
    'validation/hardware/vectors.mjs','validation/hardware/verify.py']
seconds=time.perf_counter()-before
report=dict(startUtc=started,utc=utc(),seconds=seconds,
    node=run(['node','--version'],environment).strip(),python=sys.version.split()[0],
    iverilog=version_line(run([IVERILOG,'-V'],environment),r'^Icarus Verilog version .+$','Icarus Verilog'),
    yosys=yosys_version(run([YOSYS,'-V'],environment)),
    tools=dict(iverilog=IVERILOG.name,vvp=VVP.name,yosys=YOSYS.name),
    sources={name:digest(name) for name in sources},seed=SEED,cycles=CYCLES,
    accepted=vectors['accepted'],consumed=vectors['consumed'],stalled=vectors['stalled'],
    resets=vectors['resets'],throughput=vectors['accepted']/CYCLES,
    acceptedPerSecond=vectors['accepted']/seconds,saturations=vectors['saturations'],
    symbolErrors=vectors['symbolErrors'],bitErrors=vectors['bitErrors'],
    pythonMismatch=python_mismatch,rtlOutputs=len(rtl_outputs),rtlMismatch=rtl_mismatch,
    proof=dict(engine='yowasp-yosys sat',bound=8,boundedPassed=bounded_passed,
        temporalInduction=induction_passed),
    synthesis=dict(engine='yowasp-yosys synth',top='lanescope_pam4_equalizer',passed=synthesis_passed),
    format=dict(ffeTaps=4,dfeTaps=2,sampleBits=16,sampleFractionBits=8,
        coefficientBits=16,coefficientFractionBits=14,outputBits=18,countBits=32,
        rounding='nearest, ties away from zero',overflow='signed saturation'))
(WORK/'summary.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
print(json.dumps(report,indent=2))
