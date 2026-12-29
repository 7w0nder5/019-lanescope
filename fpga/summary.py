"""Compare UART summaries with full traces. No device or serial port access."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import zlib

from bench import HEADER, COUNT, STRIDE, HERE, CORE, prepare
from transport import Decoder, encode

SUMMARY = b'LS19s001'
TOPS = ('board', 'summary_board', 'tracked_board')
COMMON = [CORE, 'folded_equalizer.sv', 'experiment.sv']


def summarize(raw):
    """Raw UART record layout is identical to the full-trace replay."""
    if len(raw) != len(HEADER)+COUNT*STRIDE or not raw.startswith(HEADER):
        raise ValueError('Expected one LS19v001 frame')
    payload = raw[len(HEADER):]
    bits = symbols = clipped = first_word = 0
    first = 0xffff
    for index, (word,) in enumerate(struct.iter_unpack('>I', payload)):
        errors = (word >> 20) & 3
        saturation = word >> 22
        if errors > 2 or saturation > 1:
            raise ValueError(f'Invalid result word at {index}')
        bits += errors
        symbols += bool(errors)
        clipped += saturation
        if first == 0xffff and (errors or saturation):
            first, first_word = index, word
    return SUMMARY + struct.pack('>4H2I', symbols, bits, clipped, first,
                                 first_word, zlib.crc32(payload))


def compare(raw, observed):
    expected = summarize(raw)
    if observed != expected:
        raise ValueError(f'Summary mismatch: expected {expected.hex()}, received {observed.hex()}')
    return dict(zip(('symbolErrors','bitErrors','saturations','firstIndex','firstWord','crc32'),
                    struct.unpack('>4H2I',observed[8:]), strict=True))


def replay(folder, top, raw, netlist=False, wrap=False):
    """Only TX is observed. No hierarchical probes are used to time a frame."""
    full = top == 'board'
    tracked = top == 'tracked_board'
    options = ['-DFULL_TRACE'] if full else []
    if tracked:
        options.append('-DTRACKED')
    if wrap:
        if not tracked or netlist:
            raise ValueError('Wrap test uses the parameterized RTL')
        options.append('-DWRAP')
    if netlist:
        share = os.environ.get('YOSYS_DATDIR')
        if not share:
            share = subprocess.check_output(['yosys-config','--datdir'], text=True).strip()
        files = ['-DNO_ICE40_DEFAULT_ASSIGNMENTS', Path(share)/'ice40/cells_sim.v', top+'.v']
    else:
        files = ['-DCHECK_PARALLEL', *COMMON, 'board.sv' if full else 'summary_board.sv']
    subprocess.run(['iverilog','-g2012','-s','summary_tb','-o','uart.vvp',
                    *options,*files,'summary_tb.sv'], cwd=folder, check=True)
    log = subprocess.check_output(['vvp','uart.vvp'], cwd=folder, text=True, timeout=600)
    interval = int(re.search(r'^period=(\d+)$', log, re.MULTILINE)[1])
    received = (folder/'observed.bin').read_bytes()
    expected = raw if full else summarize(raw)
    packets = expected*2
    if tracked:
        seq = [65534,65535,0,1] if wrap else [0,1,2,3]
        packets = b''.join(encode(i,expected) for i in seq)
        decoder = Decoder()
        decoded = decoder.feed(received)
        if [x['seq'] for x in decoded] != seq or [x['status'] for x in decoded] != ['first']+3*['ok']:
            raise ValueError(f'{top}: invalid TX stream {received.hex()}')
    if received != packets:
        raise ValueError(f'{top}: consecutive frames differ from the software reference')
    # Full mode spends two extra clocks fetching each word plus one header
    # load. In summary mode the serial drain is hidden by the next training.
    budget = 2048*6+5 + (len(raw)*120+2*COUNT+1 if full else 0)
    if interval != budget:
        raise ValueError(f'{top}: expected {budget} clocks, got {interval}')
    return interval


def fixture(folder, case):
    """Unity gain or alternating full-scale saturation, with known truth labels."""
    clamp = case == 'clamp'
    ffe = '80007fff80007fff' if clamp else '0000000000004000'
    (folder/'taps.vh').write_text(
        f"localparam [63:0] FFE=64'h{ffe};\nlocalparam [31:0] DFE=0;\n", encoding='ascii')
    events, frame = [], bytearray(HEADER)
    for t in range(2*COUNT):
        i = t-COUNT
        x = (-513,-512,-1,0,511,512,513)[t%7]
        if case == 'lastLsb' and i == COUNT-1:
            x += 1  # Same Gray decision, only the last raw record changes.
        if clamp:
            x = 32767 if t%2 == 0 else -32767
        # All four saturation taps have matching signs after the training run.
        q = (131071 if x > 0 else -131072) if clamp else x
        gray = (0,1,3,2)[sum(q >= v for v in (-512,0,512))]
        flip = 0
        if i < 0 or case == 'allWrong' or (case == 'lastWrong' and i == COUNT-1):
            flip = 3
        elif case == 'mixed' and i >= 17:
            flip = (1,3,0)[(i-17)%3]
        events.append(f'{((gray ^ flip)<<16) | (x & 65535):05x}')
        if i >= 0:
            result = (clamp<<22) | (flip.bit_count()<<20) | (gray<<18) | (q & 0x3ffff)
            frame.extend(struct.pack('>I',result))
    (folder/'events.hex').write_text('\n'.join(events)+'\n',encoding='ascii')
    return bytes(frame)


def directed(folder):
    for name in COMMON[1:]+['board.sv','summary_board.sv','summary_tb.sv']:
        shutil.copyfile(HERE/name, folder/name)
    shutil.copyfile(HERE.parent/'rtl'/CORE,folder/CORE)
    checks = {}
    for case in ('clean','lastLsb','lastWrong','mixed','allWrong','clamp'):
        raw = fixture(folder,case)
        if case == 'clean':
            replay(folder,'board',raw)
        replay(folder,'summary_board',raw)
        checks[case] = compare(raw,(folder/'observed.bin').read_bytes()[:24])
        replay(folder,'tracked_board',raw,wrap=True)
    a, b = checks['clean'], checks['lastLsb']
    if a['crc32']==b['crc32'] or any(a[k]!=b[k] for k in a if k!='crc32'):
        raise ValueError('Expected a CRC-only difference')
    return checks


def measured(folder, archives):
    """Same first-seed paths as stream.py, scored over the first 1024 symbols."""
    from stream import measured as export
    vectors = folder/'streams.hex'
    count = export(folder,vectors,archives)
    paths = json.loads((HERE/'transfer.json').read_bytes())['rows']
    rows = []
    with vectors.open(encoding='ascii') as f:
        for path in paths:
            for fit in ('local','transferred') if path['transferred'] else ('local',):
                events, raw = [], bytearray(HEADER)
                for i in range(5120):
                    reset,x,g,a,b,y = f.readline().split()
                    if int(reset) != (i==0):
                        raise ValueError('Unexpected frame boundary')
                    if i==0:
                        taps = (a,b)
                    elif taps!=(a,b):
                        raise ValueError('ROM replay requires constant taps')
                    if i < 2048:
                        events.append(f'{int(g):x}{x}')
                        if i >= 1024:
                            raw.extend(struct.pack('>I',int(y,16)))
                (folder/'events.hex').write_text('\n'.join(events)+'\n',encoding='ascii')
                (folder/'taps.vh').write_text(
                    f"localparam [63:0] FFE=64'h{a};\nlocalparam [31:0] DFE=32'h{b};\n",encoding='ascii')
                replay(folder,'summary_board',raw)
                stats = compare(raw,(folder/'observed.bin').read_bytes()[:24])
                replay(folder,'tracked_board',raw)
                rows.append({'file':path['file'],'fit':fit,**stats})
        if f.read() or len(rows)*5120 != count:
            raise ValueError('Unexpected stream count')
    return rows


def implement(folder, top, raw, prefix):
    """Rebuild the three variants with identical tool versions, constraints and seeds."""
    design = top+'.json'
    source = 'board.sv' if top == 'board' else 'summary_board.sv'
    commands = (f"read_verilog -sv {' '.join(COMMON)} {source}; "
                f"synth_ice40 -top {top} -json {design}; write_verilog -noattr {top}.v")
    period = replay(folder,top,raw)
    subprocess.run([prefix+'yosys','-ql',top+'.log','-p',commands],cwd=folder,check=True)
    if replay(folder,top,raw,netlist=True) != period:
        raise ValueError('RTL and netlist frame intervals differ')
    routes = []
    for seed in (1,2,3):
        base = f'{top}-{seed}'
        with (folder/(base+'.log')).open('wb') as log:
            subprocess.run([prefix+'nextpnr-ice40','--up5k','--package','sg48',
                            '--pcf','icebreaker.pcf','--freq','12','--seed',str(seed),
                            '--json',design,'--asc',base+'.asc','--report',base+'.json'],
                           cwd=folder,stdout=log,stderr=log,check=True)
        report = json.loads((folder/(base+'.json')).read_bytes())
        clock, = report['fmax'].values()
        if clock['constraint'] != 12 or not clock['achieved'] >= 12:
            raise ValueError('Expected one clock meeting 12 MHz')
        subprocess.run([prefix+'icepack',base+'.asc',base+'.bin'],cwd=folder,check=True)
        used = report['utilization']
        routes.append({'seed':seed,'estimatedMHz':clock['achieved'],
                       'logicCells':used['ICESTORM_LC']['used'],'ramBlocks':used['ICESTORM_RAM']['used'],
                       'bitstreamSha256':sha256((folder/(base+'.bin')).read_bytes()).hexdigest()})
    frame = raw if top == 'board' else summarize(raw)
    frames = 2
    if top == 'tracked_board':
        frame = encode(0,frame)
        frames = 4
        (folder/'tracked.bin').write_bytes((folder/'observed.bin').read_bytes())
    return {'bytes':len(frame),'frameSha256':sha256(frame).hexdigest(),'periodClocks':period,
            'rtlFramesCompared':frames,'netlistFramesCompared':frames,'routes':routes}


def version(tool, flag):
    # nextpnr writes its version to stderr, where a cold YoWASP cache
    # also reports compilation progress. Never archive the warm-up line.
    result = subprocess.run([tool,flag],text=True,capture_output=True,check=True)
    banner = f'Preparing to run {tool}. This might take a while...'
    for output in (result.stdout, result.stderr):
        for line in output.splitlines():
            if line.strip() and line != banner:
                return line
    raise ValueError(f'Missing version from {tool}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--compare',nargs=2,type=Path,metavar=('FULL','SUMMARY'))
    parser.add_argument('--archives',type=Path)
    parser.add_argument('--build',type=Path,help='fresh output directory, requires --archives')
    parser.add_argument('--yowasp',action='store_true')
    args = parser.parse_args()
    if args.compare:
        print(json.dumps(compare(*(p.read_bytes() for p in args.compare)),indent=2))
        return
    if args.build and not args.archives:
        parser.error('--build needs the original archives')
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        cases = directed(folder)
        print('Summary and sequence-wrap replay:',', '.join(cases))
        if not args.archives:
            return
        rows = measured(folder,args.archives)
        print('Verified summary frames from',len(rows),'simulated streams')
    if not args.build:
        return
    folder = args.build.resolve()
    prepare(folder,args.archives)
    for name in ('summary_board.sv','summary_tb.sv'):
        shutil.copyfile(HERE/name,folder/name)
    raw = (folder/'expected.bin').read_bytes()
    (folder/'summary.bin').write_bytes(summarize(raw))
    prefix = 'yowasp-' if args.yowasp else ''
    tools = {'iverilog':version('iverilog','-V'),'yosys':version(prefix+'yosys','-V'),
             'nextpnr':version(prefix+'nextpnr-ice40','--version')}
    result = {'target':'iCEBreaker v1.0e / iCE40UP5K-SG48','physicalBoardTested':False,
              'clockMHz':12,'tools':tools,'training':1024,'payload':1024,
              'teSummaryHex':summarize(raw).hex(),'directed':cases,'streams':rows}
    for name in TOPS:
        result[name] = implement(folder,name,raw,prefix)
        print(name,result[name]['periodClocks'],'clocks')
    sources = [HERE/n for n in ('summary.py','transport.py','summary_board.sv','summary_tb.sv','board.sv',
               'experiment.sv','folded_equalizer.sv','bench.py','stream.py','generate.mjs',
               'transfer.mjs','icebreaker.pcf','channels.py')] + [HERE.parent/'rtl'/CORE]
    result['sources'] = {f.relative_to(HERE.parent).as_posix():
                         sha256(f.read_bytes().replace(b'\r\n',b'\n')).hexdigest() for f in sources}
    (folder/'summary.json').write_bytes((json.dumps(result,indent=2)+'\n').encode())


if __name__ == '__main__':
    main()
