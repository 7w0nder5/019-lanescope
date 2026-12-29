"""Exercise transport boundaries, idle noise, packet semantics and archive consistency."""
from binascii import crc_hqx
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import sys
import unittest
from unittest.mock import patch

from summary import version
from transport import BODY, Decoder, MAGIC, SIZE, encode, unpack_body

HERE = Path(__file__).resolve().parent
RECORD = json.loads((HERE/'summary.json').read_bytes())
TE = bytes.fromhex(RECORD['teSummaryHex'])


def packet(seq):
    return encode(seq, TE)


def split(data, block):
    receiver = Decoder()
    rows = []
    for start in range(0,len(data),block):
        rows.extend(receiver.feed(data[start:start+block]))
        if len(receiver.tail) >= SIZE:
            raise AssertionError('unbounded decoder state')
    if receiver.offset + len(receiver.tail) != len(data):
        raise AssertionError('decoder length accounting')
    if receiver.stats['discardedBytes'] + len(rows)*SIZE != receiver.offset:
        raise AssertionError('discard accounting')
    return rows, receiver.report()


class TransportTests(unittest.TestCase):
    def test_cold_cache_message_is_not_a_tool_version(self):
        for key,tool,flag in [('yosys','yowasp-yosys','-V'),
                              ('nextpnr','yowasp-nextpnr-ice40','--version')]:
            value = RECORD['tools'][key]
            banner = f'Preparing to run {tool}. This might take a while...\n'
            self.assertNotEqual(value,banner.strip())
            for out,err in [(value,banner),('',banner+value)]:
                with patch('summary.subprocess.run',return_value=subprocess.CompletedProcess([],0,out,err)):
                    self.assertEqual(version(tool,flag),value)
            with patch('summary.subprocess.run',return_value=subprocess.CompletedProcess([],0,'',banner)):
                with self.assertRaises(ValueError):
                    version(tool,flag)

    def test_crc_and_fixed_packet_layout(self):
        self.assertEqual(crc_hqx(b'123456789',0xffff),0x29b1)
        for seq in [0,1,255,256,65535]:
            raw = packet(seq)
            self.assertEqual(raw[:6],b'LS2!'+seq.to_bytes(2,'big'))
            self.assertEqual(raw[6:22],TE[8:])
            self.assertEqual(len(raw),24)
            # Same bit order as the RTL; no call to crc_hqx for this check.
            reg = 0xffff
            for byte in raw[:22]:
                for j in reversed(range(8)):
                    xor = ((reg >> 15) ^ (byte >> j)) & 1
                    reg = ((reg << 1) & 0xffff) ^ (0x1021 if xor else 0)
            self.assertEqual(raw[22:],reg.to_bytes(2,'big'))
        with self.assertRaises(ValueError):
            encode(0,TE[:-1])

    def test_chunking_offset_resync_and_partial_tail(self):
        # A false marker consumes enough bytes to overlap the true start.
        data = b'noiseLS2!'+packet(65535)+packet(0)+packet(1)[:17]
        expected, report = split(data,len(data))
        self.assertEqual([(x['seq'],x['offset']) for x in expected],[(65535,9),(0,33)])
        self.assertEqual(report['crcRejects'],1)
        self.assertEqual(report['pendingBytes'],17)
        self.assertEqual(report['discardedBytes'],9)
        for n in range(1,len(data)+1):
            self.assertEqual(split(data,n),(expected,report))
        decoder = Decoder()
        self.assertEqual(decoder.feed(b'Z'*1000000+MAGIC[:3]),[])
        self.assertEqual(decoder.tail,MAGIC[:3])
        self.assertEqual(decoder.feed(packet(1)[3:])[0]['offset'],1000000)

    def test_lost_duplicate_reset_and_wrap(self):
        seq = [65534,65535,0,1,1,4,3,4,32772,32773]
        rows, report = split(b''.join(map(packet,seq)),13)
        self.assertEqual([x['status'] for x in rows],
                         ['first','ok','ok','ok','duplicate','gap','discontinuity',
                          'ok','discontinuity','ok'])
        self.assertEqual(report['duplicates'],1)
        self.assertEqual(report['missingIfForward'],2)
        self.assertEqual(report['discontinuities'],2)
        legacy = TE*4
        self.assertEqual(legacy[:24]+legacy[48:],TE*3)
        rows, report = split(packet(0)+packet(2)+packet(3),7)
        self.assertEqual(report['missingIfForward'],1)
        self.assertEqual(report['discardedBytes'],0)

    def test_all_truncation_lengths_and_partial_magic(self):
        for length in range(1,SIZE):
            data = packet(5) + packet(6)[:length]
            rows, report = split(data,3)
            self.assertEqual([r['seq'] for r in rows],[5])
            self.assertEqual(report['pendingBytes'],length)
            self.assertEqual(report['discardedBytes'],0)
        for n in (1,2,3):
            receiver = Decoder()
            self.assertEqual(receiver.feed(MAGIC[:n]),[])
            self.assertEqual(receiver.feed(b''),[])
            self.assertEqual(receiver.feed(packet(7))[0]['offset'],n)
            self.assertEqual(receiver.report()['discardedBytes'],n)

    def test_slicer_ties_and_bad_counts(self):
        for q,gray in [(-131072,0),(-513,0),(-512,1),(-1,1),(0,3),(511,3),(512,2),(131071,2)]:
            word = (gray << 18) | (q & 0x3ffff) | (2 << 20)
            body = BODY.pack(1,2,0,1023,word,0)
            self.assertEqual(unpack_body(body)['firstWord'],word)
            with self.assertRaises(ValueError):
                unpack_body(BODY.pack(1,2,0,1023,word ^ (1 << 18),0))
        for fields in [(0,1,0,65535,0),(0,0,0,0,0),(1,1,0,65535,0),
                       (0,0,1,0,0x4c0000),(2,3,0,1023,0x1c0000),
                       (1,1,0,0,0x2c0000),(0,0,0,65535,4)]:
            with self.assertRaises(ValueError):
                unpack_body(BODY.pack(*fields,0))

    def test_counterexample_and_totals(self):
        data = json.loads((HERE/'transport.json').read_bytes())
        for name,digest in data['sha256'].items():
            self.assertEqual(sha256((HERE/name).read_bytes().replace(b'\r\n',b'\n')).hexdigest(),digest)
        stats = data['counts']
        self.assertEqual(data['streams'],32)
        for name,count in [('bitFlip',32*192),('deletion',32*24),('insertion',32*25*256)]:
            self.assertEqual(stats[name]['trials'],count)
            self.assertEqual(stats[name]['alteredAccepted'],0)
            self.assertEqual(stats[name]['nextRecovered'],count)
            self.assertEqual(stats[name]['missingEdited']+stats[name]['identicalEdited'],count)
        example, = stats['insertion']['counterexamples']
        edited = bytes.fromhex(example['edited'])
        original = bytes.fromhex(example['original'])
        self.assertEqual(edited,original[:16]+b'\xe5'+original[16:])
        self.assertEqual(crc_hqx(edited[:24],0xffff),0)
        with self.assertRaisesRegex(ValueError,'Gray'):
            unpack_body(edited[6:22])
        rows, report = split(packet(0)+edited+packet(2),1)
        self.assertEqual([r['seq'] for r in rows],[0,2])
        self.assertEqual(report['invalidBodies'],1)
        self.assertEqual(report['missingIfForward'],1)

    def test_cli_strict_mode(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'capture.bin'
            for data,expected in [(packet(0)+packet(1),0),(b'',1),(TE,1),(packet(1)[:-1],1),
                                  (packet(0)+packet(2),1),(b'x'+packet(0),1)]:
                path.write_bytes(data)
                p = subprocess.run([sys.executable,'-B',HERE/'transport.py',path,'--strict'],
                                   capture_output=True)
                self.assertEqual(p.returncode,expected,p.stderr)
                self.assertIn('packets',json.loads(p.stdout))

    def test_implementation_matches_packet(self):
        r = RECORD['tracked_board']
        self.assertEqual(r['frameSha256'],sha256(packet(0)).hexdigest())
        self.assertEqual(r['bytes'],24)
        self.assertEqual(r['periodClocks'],RECORD['summary_board']['periodClocks'])
        self.assertEqual(r['rtlFramesCompared'],4)
        self.assertEqual(r['netlistFramesCompared'],4)
        self.assertEqual([x['seed'] for x in r['routes']],[1,2,3])
        self.assertTrue(all(x['estimatedMHz']>=12 for x in r['routes']))


if __name__ == '__main__':
    unittest.main()
