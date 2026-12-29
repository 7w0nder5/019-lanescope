"""Read an LS2! capture incrementally. No serial port access."""
from argparse import ArgumentParser
from binascii import crc_hqx
from pathlib import Path
from struct import Struct
import json

MAGIC = b'LS2!'
BODY = Struct('>4H2I')
SIZE = len(MAGIC) + 2 + BODY.size + 2


def encode(seq, summary):
    """Wrap the original 16-byte diagnostic body without changing its fields."""
    if len(summary) != 24 or summary[:8] != b'LS19s001':
        raise ValueError('Expected one LS19s001 packet')
    packet = MAGIC + seq.to_bytes(2, 'big') + summary[8:]
    return packet + crc_hqx(packet, 0xffff).to_bytes(2, 'big')


def unpack_body(data):
    symbols, bits, clips, first, result, checksum = BODY.unpack(data)
    if not (symbols <= 1024 and symbols <= bits <= 2*symbols and clips <= 1024):
        raise ValueError('Invalid diagnostic counters')
    if not (symbols or clips):
        if first != 0xffff or result:
            raise ValueError('Expected no first fault')
    else:
        errors = (result >> 20) & 3
        clipped = result >> 22
        if not (first < 1024 and (errors or clipped) and errors <= 2 and clipped <= 1):
            raise ValueError('Invalid first fault')
        # Cross-check the fields the slicer produced on the same symbol.
        # Sign-extend the 18-bit Q8 word before applying the three thresholds.
        q8 = (result & 0x1ffff) - (result & 0x20000)
        gray = 0 if q8 < -512 else 1 if q8 < 0 else 3 if q8 < 512 else 2
        if gray != ((result >> 18) & 3):
            raise ValueError('First Gray decision disagrees with Q8')
        if clipped and q8 not in (-131072,131071):
            raise ValueError('First saturation is not at a clamp')
        remaining = 1023 - first
        sym = symbols - bool(errors)
        if not (0 <= clips-clipped <= remaining and 0 <= sym <= remaining and
                sym <= bits-errors <= 2*sym):
            raise ValueError('First fault disagrees with totals')
    return dict(symbolErrors=symbols, bitErrors=bits, saturations=clips, firstIndex=first,
                firstWord=result, crc32=checksum)


class Decoder:
    """Keep at most 23 bytes between reads. Positions count bytes from file start."""
    def __init__(self):
        self.tail = b''
        self.offset = 0
        self.previous = None
        self.stats = dict(packets=0, discardedBytes=0, crcRejects=0, invalidBodies=0,
                          duplicates=0, gapEvents=0, missingIfForward=0, discontinuities=0)

    def feed(self, block):
        """Consume a whole block. Rescan one byte past each rejected marker."""
        data = self.tail + block
        pos = 0
        packets = []
        while True:
            start = data.find(MAGIC, pos)
            if start < 0:
                start = len(data)
                for n in range(min(len(MAGIC)-1,len(data)-pos),0,-1):
                    if data.endswith(MAGIC[:n]):
                        start -= n
                        break
            self.stats['discardedBytes'] += start - pos
            pos = start
            if pos + SIZE > len(data):
                break
            record = data[pos:pos+SIZE]
            if crc_hqx(record, 0xffff):
                self.stats['crcRejects'] += 1
            else:
                try:
                    fields = unpack_body(record[6:-2])
                except ValueError:
                    self.stats['invalidBodies'] += 1
                else:
                    seq = int.from_bytes(record[4:6],'big')
                    status = self._sequence(seq)
                    self.stats['packets'] += 1
                    packets.append(dict(offset=self.offset+pos, seq=seq, status=status, **fields))
                    pos += SIZE
                    continue
            self.stats['discardedBytes'] += 1
            pos += 1
        self.offset += pos
        self.tail = data[pos:]
        return packets

    def _sequence(self, seq):
        # A jump of at least half the ring is ambiguous. Rebase on the new frame.
        previous = self.previous
        self.previous = seq
        if previous is None:
            return 'first'
        step = (seq - previous) & 0xffff
        if step == 1:
            return 'ok'
        if step == 0:
            self.stats['duplicates'] += 1
            return 'duplicate'
        if step >= 0x8000:
            self.stats['discontinuities'] += 1
            return 'discontinuity'
        self.stats['gapEvents'] += 1
        self.stats['missingIfForward'] += step - 1
        return 'gap'

    def report(self):
        return dict(**self.stats, pendingBytes=len(self.tail))


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('capture', type=Path, help='raw bytes, including partial packets')
    parser.add_argument('--packets', action='store_true', help='print each accepted packet as JSON')
    parser.add_argument('--strict', action='store_true', help='return a failing status for any anomaly')
    args = parser.parse_args()
    decoder = Decoder()
    with args.capture.open('rb') as stream:
        while block := stream.read(65536):
            for packet in decoder.feed(block):
                if args.packets:
                    print(json.dumps(packet))
    report = decoder.report()
    print(json.dumps(report))
    if args.strict and (not report['packets'] or any(v for k,v in report.items() if k != 'packets')):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
