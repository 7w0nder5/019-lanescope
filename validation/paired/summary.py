"""Design-based summaries of the factorial experiment.

Treat the channel as the sampling unit. Condition on the deliberately
balanced 128 strata. For uncertainty, average repeats first. Neither
the bits nor the two replicas are counted as independent channels.
"""
import argparse
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
PATHS = ['adc', 'linear', 'dfe', 'oracle', 'nlms', 'rls', 'viterbi', 'bcjr', 'fixed']
NEVENTS = 4096
STRATA = 128


def interval(delta):
    mu = delta.mean()
    by_cell = delta.reshape(-1, STRATA)
    variance = by_cell.var(axis=0, ddof=1).sum() / (STRATA ** 2 * len(by_cell))
    radius = 1.95996398454 * np.sqrt(variance)
    return [float(mu - radius), float(mu + radius)]


def paired(delta):
    return dict(meanDelta=float(delta.mean()), confidence95=interval(delta),
                better=int(np.sum(delta < 0)), ties=int(np.sum(delta == 0)), worse=int(np.sum(delta > 0)))


def summarize(matrix):
    n = len(matrix)
    assert n % (2 * STRATA) == 0
    np.testing.assert_array_equal(matrix[:, 0], np.arange(n) // 2)
    np.testing.assert_array_equal(matrix[:, 1], np.arange(n) % 2)
    np.testing.assert_array_equal(matrix[:, 2], np.arange(n) + 590000000)
    np.testing.assert_array_equal(matrix[::2, 3], matrix[1::2, 3])
    errors = matrix[:, 5:14]
    assert np.all((errors >= 0) & (errors <= NEVENTS))
    # Paired array is ordered by id, then by replica.
    channels = errors.reshape(-1, 2, len(PATHS)).mean(axis=1) / NEVENTS
    ref = channels[:, PATHS.index('dfe')]
    receivers = {}
    for k, name in enumerate(PATHS):
        series = channels[:, k]
        halves = errors[:, k].reshape(-1, 2) / NEVENTS
        receivers[name] = dict(errors=int(errors[:, k].sum()), ber=float(series.mean()),
                               confidence95=interval(series), zeroErrorRuns=int(np.sum(errors[:, k] == 0)),
                               p95=float(np.quantile(series, 0.95)),
                               median=float(np.median(series)), pairedVsDfe=paired(series - ref),
                               meanReplicaGap=float(np.abs(halves[:, 0] - halves[:, 1]).mean()))
    levels = []
    loss = matrix[::2, 3] * 1e-3
    for low in range(0, 56, 4):
        high = low + 4 if low < 52 else np.inf
        selected = channels[(loss >= low) & (loss < high)]
        if len(selected):
            levels.append(dict(low=low, high=high if np.isfinite(high) else None, n=len(selected),
                               ber=selected.mean(axis=0).tolist()))
    assert sum(b['n'] for b in levels) == len(channels)
    strata = channels.reshape(-1, STRATA, len(PATHS)).mean(axis=0)
    # Pair both payloads first. Retain integer sufficient statistics for
    # the follow-up contrast so the UI can pool arbitrary sets of strata.
    delta = (errors[:, PATHS.index('dfe')]-errors[:, PATHS.index('linear')]).reshape(-1, 2).sum(axis=1)
    contrast = []
    for group in delta.reshape(-1, STRATA).T:
        contrast.append(dict(n=len(group), sum=int(group.sum()), squares=int(group@group),
                             saved=int(-group[group<0].sum()), added=int(group[group>0].sum()),
                             better=int(np.sum(group<0)),worse=int(np.sum(group>0))))
    factors = {}
    for key, shift, mask in [('baud', 0, 3), ('length', 2, 3), ('boost', 4, 1), ('adcBits', 5, 1), ('jitter', 6, 1)]:
        values = (np.arange(STRATA) >> shift) & mask
        factors[key] = [strata[values == v].mean(axis=0).tolist() for v in range(mask + 1)]
    return dict(channels=len(channels), strata=STRATA, perCell=len(channels) // STRATA, replicas=2,
                transmissions=n, bitsPerReceiver=n * NEVENTS, paths=PATHS, receivers=receivers,
                lossBins=levels, factors=factors, stratumMeans=strata.tolist(), dfeVsLinear=contrast,
                clippedRuns=int(np.sum(matrix[:, 4] > 0)), limitedFixedRuns=int(np.sum(matrix[:, 15] > 0)),
                longestDfeBurst=int(matrix[:, 14].max()))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', nargs='?', default=HERE, type=Path)
    parser.add_argument('--save', action='store_true')
    args = parser.parse_args()
    record = json.loads((args.folder / 'record.json').read_text())
    data = gzip.decompress((args.folder / 'paired.csv.gz').read_bytes())
    assert sha256(data).hexdigest() == record['csvDigest']
    assert next(csv.reader([data.split(b'\n', 1)[0].decode()])) == record['columns']
    rows = np.fromstring(data.split(b'\n', 1)[1].strip().replace(b'\n', b','), dtype=np.int64, sep=',')
    results = summarize(rows.reshape(record['trials'], len(record['columns'])))
    for key in PATHS:
        print(key, results['receivers'][key]['ber'])
    if args.save:
        (args.folder / 'summary.json').write_text(json.dumps(results, indent=2) + '\n')
