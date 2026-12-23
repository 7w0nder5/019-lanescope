"""Drive the unmodified receive chain from external measured S4P files."""
import argparse
from hashlib import sha256
import json
import subprocess
from pathlib import Path
from zipfile import ZipFile

folder = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('directory', type=Path)
parser.add_argument('--save', action='store_true')
args = parser.parse_args()
results = json.loads((folder / 'results.json').read_text())
settings = {
    'board': dict(rate=20, rise=30, noise=2, boost=9, ffe=11, dfe=6),
    'cable': dict(rate=53.125, rise=11, noise=4, boost=9, ffe=11, dfe=6)
}
replays = []
for key, config in settings.items():
    source = results[key]
    path = args.directory / source['archive']
    assert sha256(path.read_bytes()).hexdigest() == source['sha256']
    with ZipFile(path) as archive:
        for row in source['paths']:
            name = row['file']
            data = archive.read(name)
            proc = subprocess.check_output(['node', str(folder / 'replay.mjs'), json.dumps(config)], input=data)
            record = json.loads(proc)
            assert record['risePs'] >= 0.5e3 / source['bandsGHz'][-1]
            assert record['payloadBits'] == 8192
            assert all(0 <= record[k] <= record['payloadBits'] for k in ('adc', 'linear', 'dfe', 'genie', 'viterbi', 'bcjr', 'fixed'))
            replays.append(dict(file=name, source=key, **record))
            print(name, round(record['lossDb'], 2), record['adc'], record['dfe'], record['bcjr'])
if args.save:
    (folder / 'replays.json').write_text(json.dumps(dict(settings=settings, paths=replays), indent=2) + '\n')
