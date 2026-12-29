"""Independent checks of the wire format and the offline implementation record."""
from hashlib import sha256
import json
import unittest

from summary import HERE, compare, summarize


class SummaryTests(unittest.TestCase):
    def test_first_fault_is_not_necessarily_a_bit_error(self):
        # A positive clamp at symbol 1, a two-bit error at the very end.
        raw = b'LS19v001' + bytes(4) + bytes.fromhex('0049ffff') + bytes(1021*4) + bytes.fromhex('00200000')
        packet = summarize(raw)
        self.assertEqual(packet[:20], b'LS19s001'+bytes.fromhex('0001 0002 0001 0001 0049ffff'))
        self.assertEqual(len(packet),24)
        # Bit-at-a-time reference; independent of zlib and HDL byte updates.
        reg = 0xffffffff
        for byte in raw[8:]:
            for i in range(8):
                low = (reg ^ (byte >> i)) & 1
                reg >>= 1
                if low:
                    reg ^= 0xedb88320
        self.assertEqual(int.from_bytes(packet[20:],'big'),reg ^ 0xffffffff)
        for i in range(len(packet)):
            changed = bytearray(packet)
            changed[i] ^= 1
            with self.assertRaises(ValueError):
                compare(raw, changed)

    def test_invalid_lengths_versions_and_fields(self):
        raw = b'LS19v001' + bytes(4096)
        packet = summarize(raw)
        for bad in (raw[:-1],raw*2,packet+raw[24:],raw[:-4]+bytes.fromhex('00300000'),
                    raw[:-4]+bytes.fromhex('00800000')):
            with self.assertRaises(ValueError):
                summarize(bad)
        for bad in (packet[:-1],packet*2,raw):
            with self.assertRaises(ValueError):
                compare(raw,bad)

    def test_recorded_scopes(self):
        r = json.loads((HERE/'summary.json').read_bytes())
        self.assertFalse(r['physicalBoardTested'])
        self.assertEqual(r['clockMHz'],12)
        for name,digest in r['sources'].items():
            data = (HERE.parent/name).read_bytes().replace(b'\r\n',b'\n')
            self.assertEqual(sha256(data).hexdigest(),digest,name)
        legacy = json.loads((HERE/'implementation.json').read_bytes())
        self.assertEqual(r['board']['frameSha256'],legacy['softwareFrameSha256'])
        self.assertEqual(r['summary_board']['frameSha256'],sha256(bytes.fromhex(r['teSummaryHex'])).hexdigest())
        self.assertEqual(r['summary_board']['periodClocks'],2048*6+5)
        self.assertEqual(r['board']['periodClocks'],2048*6+5 + 4104*120 + 2*1024+1)
        for top in ('board','summary_board'):
            config = r[top]
            self.assertEqual(config['rtlFramesCompared'],2)
            self.assertEqual(config['netlistFramesCompared'],2)
            self.assertEqual([x['seed'] for x in config['routes']],[1,2,3])
            self.assertTrue(all(x['estimatedMHz']>=12 for x in config['routes']))
        cases = r['directed']
        self.assertEqual(cases['clean']['firstIndex'],65535)
        self.assertEqual(cases['lastWrong']['firstIndex'],1023)
        self.assertEqual(cases['lastWrong']['bitErrors'],2)
        self.assertEqual(cases['mixed']['firstIndex'],17)
        self.assertEqual(cases['allWrong']['bitErrors'],2048)
        self.assertEqual(cases['allWrong']['symbolErrors'],1024)
        self.assertEqual(cases['clamp']['saturations'],1024)
        self.assertEqual(cases['clamp']['bitErrors'],0)
        transfer = json.loads((HERE/'transfer.json').read_bytes())
        expected = [(row['file'],fit) for row in transfer['rows']
                    for fit in ('local','transferred') if row[fit]]
        self.assertEqual([(s['file'],s['fit']) for s in r['streams']],expected)
        self.assertTrue(any(s['bitErrors']>0 for s in r['streams']))
        for s in r['streams']:
            self.assertLessEqual(s['symbolErrors'],s['bitErrors'])
            self.assertLessEqual(s['bitErrors'],2*s['symbolErrors'])
            self.assertEqual(s['firstIndex']==65535,s['symbolErrors']==s['saturations']==0)
        te = r['streams'][0]
        self.assertEqual(bytes.fromhex(r['teSummaryHex']),
                         b'LS19s001'+bytes(6)+b'\xff\xff'+bytes(4)+te['crc32'].to_bytes(4,'big'))


if __name__ == '__main__':
    unittest.main()
