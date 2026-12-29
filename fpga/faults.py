"""Offline mutation census on the 32 channel/fit summaries in summary.json."""
from argparse import ArgumentParser
from binascii import crc_hqx
from hashlib import sha256
import json
from pathlib import Path

from transport import Decoder, BODY, SIZE, MAGIC, encode

HERE = Path(__file__).resolve().parent


def mutations(packet):
    for i in range(SIZE):
        for bit in range(8):
            yield 'bitFlip', packet[:i] + bytes([packet[i] ^ (1 << bit)]) + packet[i+1:]
        yield 'deletion', packet[:i] + packet[i+1:]
    for i in range(SIZE+1):
        for byte in range(256):
            yield 'insertion', packet[:i] + bytes([byte]) + packet[i:]


def survey(rows):
    totals = {}
    for row in rows:
        body = BODY.pack(*(row[k] for k in ('symbolErrors','bitErrors','saturations',
                                            'firstIndex','firstWord','crc32')))
        frames = [encode(i, b'LS19s001'+body) for i in range(4)]
        for name, edited in mutations(frames[1]):
            if name not in totals:
                totals[name] = dict(trials=0, missingEdited=0, identicalEdited=0,
                                    nextRecovered=0, alteredAccepted=0, recoveryAtFourth=0,
                                    counterexamples=[])
            t = totals[name]
            t['trials'] += 1
            stream = frames[0] + edited + frames[2] + frames[3]
            # Ablation at the known second packet boundary. Count changed
            # words that a marker and checksum alone would have admitted.
            middle = stream[SIZE:2*SIZE]
            if middle != frames[1] and middle.startswith(MAGIC) and not crc_hqx(middle,0xffff):
                t['counterexamples'].append(dict(file=row['file'],fit=row['fit'],
                                                 original=frames[1].hex(),edited=edited.hex()))
            decoder = Decoder()
            decoded = decoder.feed(stream)
            seq = [item['seq'] for item in decoded]
            if seq[0] != 0 or seq[-1] != 3 or decoder.tail:
                raise ValueError('Lost framing past the second intact successor')
            for item in decoded:
                start = item['offset']
                packet = stream[start:start+SIZE]
                if item['seq'] >= 4 or packet != frames[item['seq']]:
                    t['alteredAccepted'] += 1
            if any(stream[x['offset']:x['offset']+SIZE] == frames[1] for x in decoded):
                t['identicalEdited'] += 1
            elif 1 not in seq:
                t['missingEdited'] += 1
            if 2 in seq:
                t['nextRecovered'] += 1
            else:
                t['recoveryAtFourth'] += 1
            if decoder.stats['missingIfForward'] != 4-len(seq):
                raise ValueError(f'Incorrect gap count for {seq}')
    return totals


def census():
    rows = json.loads((HERE/'summary.json').read_bytes())['streams']
    return dict(source='summary.json', streams=len(rows), sequences=[0,1,2,3], editedSequence=1,
                counts=survey(rows),
                sha256={f:sha256((HERE/f).read_bytes().replace(b'\r\n',b'\n')).hexdigest()
                        for f in ('summary.json','transport.py','faults.py')})


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', help='replace the checked-in counts')
    args = parser.parse_args()
    report = census()
    path = HERE/'transport.json'
    if args.write:
        path.write_bytes((json.dumps(report,indent=2)+'\n').encode())
    elif json.loads(path.read_bytes()) != report:
        raise ValueError('Transport counts or source hashes changed')
    print(json.dumps(report['counts'],indent=2))


if __name__ == '__main__':
    main()
