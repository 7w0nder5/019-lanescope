"""Independent 16-state symbol-pair model. Run from the repository root."""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import scipy
from scipy.special import ndtr


def parameters(seeds):
    """Unsigned wraparound is part of SplitMix64."""
    state = np.array(seeds, dtype=np.uint64)[:, None]
    offsets = np.arange(1, 8, dtype=np.uint64)
    z = state + offsets * np.uint64(0x9E3779B97F4A7C15)
    z = (z ^ (z >> 30)) * np.uint64(0xBF58476D1CE4E5B9)
    z = (z ^ (z >> 27)) * np.uint64(0x94D049BB133111EB)
    u = ((z ^ (z >> 31)) >> 11) / float(2 ** 53)
    return (0.9 + 0.2 * u[:, 0], 0.05 + 0.93 * u[:, 1], 0.18 + 0.34 * u[:, 2],
            0.5 * u[:, 3] - 0.25, np.array([-2., 0., 2.]) + 0.36 * u[:, 4:] - 0.18)


def direct(seeds, weight):
    gain, tap, sigma, bias, thresholds = parameters(seeds)
    levels = np.arange(-3., 4., 2.)
    tx = np.repeat(levels, 4)
    decision = np.tile(levels, 4)
    correct = tx == decision
    # Hamming distances between 00, 01, 11, 10
    penalty = np.array([0, 1, 2, 1, 1, 0, 1, 2, 2, 1, 0, 1, 1, 2, 1, 0]) / 2
    # Each state is the pair (x[n-1], decision[n-1]).
    shift = (tx - weight * decision) * tap[:, None]
    means = gain[:, None, None] * levels + shift[:, :, None] + bias[:, None, None]
    scaled = (thresholds[:, None, None, :] - means[..., None]) / sigma[:, None, None, None]
    # Break at the mean to keep the sign of very small probabilities.
    left = np.diff(ndtr(np.minimum(scaled, 0)), axis=3, prepend=0., append=0.5)
    right = -np.diff(ndtr(-np.maximum(scaled, 0)), axis=3, prepend=0.5, append=0.)
    p = ((left + right) / 4).reshape(-1, 16, 16)
    assert np.all(p >= -1e-16)
    np.testing.assert_allclose(p.sum(axis=2), 1., rtol=0, atol=1e-14)
    # Add a rank-one normalizer to I-P^T instead of dropping an equation.
    pi = np.linalg.solve(np.eye(16) + 1 - p.transpose(0, 2, 1), np.ones((*p.shape[:2], 1)))[..., 0]
    np.testing.assert_allclose(pi.sum(axis=1), 1., rtol=0, atol=4e-15)
    ber = pi @ penalty
    if weight != 1.0:
        return ber
    # Delete the four correct states. First passage from the other twelve
    # gives the length distribution independently of the stationary solve.
    launch = p[:, 0, :][:, ~correct]
    launch /= launch.sum(axis=1, keepdims=True)
    q = p[:, ~correct, :][:, :, ~correct]
    lifetime = np.linalg.solve(np.eye(12) - q, np.ones((*q.shape[:2], 1)))[..., 0]
    survive = np.linalg.matrix_power(q, 7).sum(axis=2)
    return dict(ber=ber, ser=pi[:, ~correct].sum(axis=1),
                ideal=p[:, 0, :] @ penalty,
                burst=(launch * lifetime).sum(axis=1), tail=(launch * survive).sum(axis=1))


def compare(data, detune):
    diffs = {}
    for i in range(0, len(data), 512):
        part = data[i:i + 512]
        seeds = [item['seed'] for item in part]
        ref = direct(seeds, 1.)
        ref['raw'] = direct(seeds, 0.)
        if detune:
            ref['detuned'] = direct(seeds, 0.9)
        for key, result in ref.items():
            values = np.array([item[key] for item in part])
            np.testing.assert_allclose(result, values, atol=1e-11 if key == 'burst' else 2e-12, rtol=0)
            diffs[key] = max(diffs.get(key, 0.), float(np.max(np.abs(result - values))))
    return dict(rows=len(data), distinct=len(set(row['seed'] for row in data)), maxAbsolute=diffs)


def ledger(base, partial):
    rows = [json.loads(row) for row in (base / 'minutes.jsonl').read_text().splitlines()]
    if not partial:
        rows.append(json.loads((base / 'result.json').read_text()))
    return [worker[key] for row in rows for worker in row['workers'] for key in ('last', 'longest', 'worst')]


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--partial', action='store_true')
    parser.add_argument('--save', action='store_true')
    args = parser.parse_args()
    result = dict(numpy=np.__version__, scipy=scipy.__version__)
    output = subprocess.check_output(['node', 'validation/reference.mjs'], text=True)
    test = [json.loads(line) for line in output.splitlines()]
    assert [item['seed'] for item in test] == list(range(32768))
    result['sweep'] = compare(test, True)
    for name in ('continuous', 'ten-hours'):
        result[name] = compare(ledger(Path('validation') / name, args.partial), False)
    report = json.dumps(result, indent=2)
    print(report)
    if args.save and not args.partial:
        Path('validation/reference.json').write_text(report + '\n')
