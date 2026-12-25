"""Exercise ready/valid control and compare the folded RTL with integer models."""
import argparse
from pathlib import Path
import json
import random
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
SEED = 19019


def directed():
    """Half-LSB ties, slicer boundaries, both clamps and per-symbol tap changes."""
    for sample in (-513, -512, -511, -1, 0, 1, 511, 512, 513):
        yield sample, 1, [16384, 0, 0, 0, 0, 0]
    for sample in (-1, 1):
        for coefficient in (8191, 8192, 8193):
            yield sample, 2, [coefficient, 0, 0, 0, 0, 0]
    for coefficient in (32767, -32768):
        for _ in range(6):
            yield 32767, 0, [coefficient]*4 + [0, 0]
    rng = random.Random(SEED)
    for _ in range(4096):
        yield rng.randrange(-32768, 32768), rng.randrange(4), [
            rng.randrange(-32768, 32768) for _ in range(6)]


def write_stress(file):
    history = [0]*5
    count = 0
    for sample, ref, coeff in directed():
        samples = [sample, *history[:3], -history[3], -history[4]]
        total = sum(x*y for x, y in zip(samples, coeff, strict=True))
        q = (abs(total) + 8192) // 16384
        if total < 0:
            q = -q
        value = min(131071, max(-131072, q))
        level = sum(value >= limit for limit in (-512, 0, 512))
        gray = (0, 1, 3, 2)[level]
        errors = (gray ^ ref).bit_count()
        packed = ((value != q) << 22) | (errors << 20) | (gray << 18) | (value & 0x3ffff)
        history = [sample, history[0], history[1], 512*level-768, history[3]]
        weights = ''.join(f'{x & 65535:04x}' for x in reversed(coeff))
        print(int(count == 0), f'{sample & 65535:04x}', ref, weights[8:], weights[:8], f'{packed:x}', file=file)
        count += 1
    return count


def measured(folder, vectors, archives):
    from channels import SOURCES, original
    paths = []
    for key in ('board', 'cable'):
        with original(archives, key) as z:
            for entry in SOURCES[key]['paths']:
                name = entry['file']
                if Path(name).name != name:
                    raise ValueError('Expected a flat S4P filename')
                (folder / name).write_bytes(z.read(name))
                paths.append(name)
    report = json.loads(subprocess.check_output(
        ['node', HERE / 'transfer.mjs', folder, vectors]))
    if report != json.loads((HERE / 'transfer.json').read_bytes()):
        raise ValueError('Measured-path simulation differs from the recorded report')
    if [entry['file'] for entry in report['rows']] != paths:
        raise ValueError('Path order differs from the verified archive')
    print(report['summary'])
    return (len(paths) + report['summary']['paths']) * (1024 + 4096)


def run(archives=None):
    for program in ["iverilog", "vvp"] + (["node"] if archives is not None else []):
        if not shutil.which(program):
            raise SystemExit(f"Missing {program} on PATH. See fpga/README.md for build requirements.")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        vectors = folder / 'vectors.hex'
        with vectors.open('x', encoding='ascii', newline='\n') as file:
            count = write_stress(file)
        if archives is not None:
            count += measured(folder, vectors, archives)
        subprocess.run(['iverilog', '-g2012', '-s', 'stream_tb', '-o', 'sim.vvp',
                        HERE / 'folded_equalizer.sv', HERE / 'stream_tb.sv'], cwd=folder, check=True)
        for mode in ([], ['+stress']):
            log = subprocess.check_output(['vvp', 'sim.vvp', *mode], cwd=folder, text=True)
            if f'checked={count} ' not in log:
                raise ValueError(log)
            print(log.splitlines()[0])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archives', type=Path, help='add the two IEEE source ZIPs from this directory')
    run(parser.parse_args().archives)
