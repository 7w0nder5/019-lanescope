"""Validate the two public archive digests and every mixed-mode matrix.

Supply the original ZIPs. No extraction onto disk or data redistribution.
"""
import argparse
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile

import numpy as np
import skrf as rf

folder = Path(__file__).resolve().parent
archives = [
    ('shanbhag_01_0511.zip', '42b4ec443a4f13578e226aed18b773945db5a0773a9617c278cb741276cf3b83', 11),
    ('matoglu_3ck_adhoc_01_030420_channels.zip', '90c399fab13f90ee3932e08eb7febc6fe7178346f2c7e7b6a596d274417db515', 66),
]
# IEEE P802.3ck, Matoglu, 4 March 2020, pp. 2-3. MCB included.
targets = {
    'P1TX1_P2RX1.s4p': 17.92, 'P1TX2_P2RX2.s4p': 17.09, 'P1TX3_P2RX3.s4p': 17.52,
    'P1TX4_P2RX4.s4p': 17.76, 'P1TX5_P2RX5.s4p': 18.17, 'P1TX6_P2RX6.s4p': 18.29,
    'P1TX7_P2RX7.s4p': 18.77, 'P1TX8_P2RX8.s4p': 18.59,
    'P2TX1_P1RX1.s4p': 17.60, 'P2TX2_P1RX2.s4p': 18.58, 'P2TX3_P1RX3.s4p': 17.63,
    'P2TX4_P1RX4.s4p': 17.72, 'P2TX5_P1RX5.s4p': 17.79, 'P2TX6_P1RX6.s4p': 18.33,
    'P2TX7_P1RX7.s4p': 17.97, 'P2TX8_P1RX8.s4p': 18.63,
}
thru = 'TEC_Whisper27in_THRU_G14G15.s4p'


def check(data, name):
    text = StringIO(data.decode('ascii'))
    text.name = name
    network = rf.Network(text)
    network.renumber([0, 1, 2, 3], [0, 2, 1, 3])
    network.se2gmm(p=2)
    np.testing.assert_allclose(network.z0.real, np.broadcast_to([100, 100, 25, 25], network.z0.shape))
    output = subprocess.check_output(['node', str(folder / 'convert.mjs')], input=data)
    rows = np.frombuffer(output, '<f8').reshape(-1, 33)
    np.testing.assert_allclose(rows[:, 0], network.f, atol=1e-5, rtol=2e-15)
    actual = rows[:, 1:].copy().view('<c16').reshape(-1, 4, 4)
    err = np.max(np.abs(network.s - actual))
    assert err < 1e-11, (name, err)
    return network.f, actual, float(err)


def evaluate(path, cable):
    maximum, points = 0., 0
    results = []
    coupling = []
    bands = [1, 5, 10, 12.5, 15, 20] if not cable else [1, 5, 10, 15, 20, 25, 26.56, 30, 35, 40, 45, 50]
    label, digest, files = archives[int(cable)]
    assert sha256(path.read_bytes()).hexdigest() == digest
    with ZipFile(path) as archive:
        assert len(archive.namelist()) == files
        for name in sorted(archive.namelist()):
            data = archive.read(name)
            if cable:
                assert b'!$PORT_MAP: 1|1|<<<<<<|2|2|>>>>>>|3|3|<<<<<<|4|4|>>>>>>|' in data
            else:
                assert b'!! Port   1  ----->  Side A' in data and b'!! Port   3  ----->  Side A' in data
            freq, s, error = check(data, name)
            maximum = max(maximum, error)
            points += len(freq)
            at = [int(np.argmin(abs(freq - v * 1e9))) for v in bands]
            np.testing.assert_allclose(freq[at], np.array(bands) * 1e9, atol=1e-4, rtol=0)
            if name not in targets and name != thru:
                coupling.append(abs(s[at, 1, 0]) ** 2)
                continue
            dd = s[:, 1, 0]
            loss = -20 * np.log10(abs(dd[at]))
            phase = np.unwrap(np.angle(dd))
            delay = -np.gradient(phase, freq) / (2 * np.pi)
            group = delay[(freq >= 1.e9) & (freq <= 10.e9)] * 1e9
            row = dict(file=name, lossDb=np.round(loss, 6).tolist(),
                       delayNs=round(float(np.median(group)), 6),
                       ddReturnDb=np.round(20 * np.log10(abs(s[at, 0, 0])), 6).tolist(),
                       cd21Db=np.round(20 * np.log10(abs(s[at, 3, 0])), 6).tolist())
            if cable:
                row['reportedDb'] = targets[name]
                row['deltaDb'] = round(float(loss[bands.index(26.56)]) - targets[name], 6)
            results.append(row)
    assert len(results) == (16 if cable else 1)
    # Across-file distribution, not the incoherent sum of simultaneous aggressors.
    cross = np.round(10 * np.log10(np.percentile(coupling, [10, 50, 90], axis=0)), 6)
    return dict(archive=label, sha256=digest, files=files, rows=points, maxComplexError=maximum,
                bandsGHz=bands, paths=results, couplingDb=cross.tolist())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    parser.add_argument('--save', action='store_true')
    args = parser.parse_args()
    board, cable = [evaluate(args.directory / name, bool(i)) for i, (name, _, _) in enumerate(archives)]
    count = board['rows'] + cable['rows']
    diff = [row['deltaDb'] for row in cable['paths']]
    assert count == 352011 and max(map(abs, diff)) <= 0.005
    report = dict(skrf=rf.__version__, frequencies=count, complexValues=count * 16,
                  maxReportDeltaDb=max(map(abs, diff)), board=board, cable=cable)
    print(count, board['maxComplexError'], cable['maxComplexError'], diff, flush=True)
    if args.save:
        (folder / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
