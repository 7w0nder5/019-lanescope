"""Measure authored source, tests, verification, tools and prose separately.
Use a clean source tree. Both totals exclude data, generated code, presets on disk,
screenshots, dependency trees, release archives and the built application.
"""
import argparse
import json
from pathlib import Path

CODE={'.mjs','.py','.css','.html','.cpp','.hpp','.sv'}
EXCLUDED={'src/evidence.mjs','src/steel.mjs','src/migration.mjs','web/evidence.mjs'}
CATEGORIES={'src':'implementation','web':'implementation','rtl':'implementation','cli.mjs':'implementation',
            'tests':'tests','validation':'validation','tools':'tools','README.md':'docs','README.en.md':'docs','docs':'docs'}


def measure(root):
    if not (root/'package.json').is_file():
        raise FileNotFoundError('Run against an extracted source tree')
    totals = {}
    for name,category in CATEGORIES.items():
        item = root/name
        files = [item] if item.is_file() else item.rglob('*')
        for path in files:
            if not path.is_file() or path.is_symlink():
                continue
            key = path.relative_to(root).as_posix()
            if key in EXCLUDED:
                continue
            if category=='docs':
                if path.suffix!='.md':
                    continue
            elif path.suffix not in CODE:
                continue
            text = path.read_text(encoding='utf8')
            if key=='src/wave.mjs':
                text = ''.join(line for line in text.splitlines(True) if not line.startswith('export const WAVE_DEMO='))
            count = totals.setdefault(category,dict(files=0,bytes=0,lines=0,nonblank=0))
            count['bytes']+=len(text.encode())
            count['files']+=1
            count['lines']+=len(text.splitlines())
            count['nonblank']+=sum(bool(line.strip()) for line in text.splitlines())
    for name,keys in [('code',['implementation','tests','validation','tools']),('all',list(totals))]:
        totals[name]={k:sum(totals[label][k] for label in keys) for k in totals['implementation']}
    return totals


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('roots',type=Path,nargs='*',default=[Path(__file__).resolve().parents[1]])
    for path in parser.parse_args().roots:
        print(path.resolve().name,json.dumps(measure(path)))
