"""Cross-language replay starting at identical physical excitations.

Independent vectorized telegrapher solution, scipy FFT filtering, timing
search and NumPy SVD ridge fit. Never import JS coefficients as reference.
"""
import argparse
import json
import subprocess
from collections import defaultdict
from pathlib import Path

import numpy as np
import scipy
from scipy.signal import fftconvolve

DIR = Path(__file__).resolve().parent
SPS = 16
N = 2048
LEVELS = np.arange(-3, 4, 2)
GRAY = np.array([0, 1, 3, 2])
maxima = defaultdict(float)
counts = defaultdict(int)


def compare(name, ref, observed, tolerance=1e-8):
    diff = float(np.max(abs(ref - observed)))
    assert diff <= tolerance, (name, diff, tolerance)
    maxima[name] = max(maxima[name], diff)
    counts[name] += np.size(ref)


def read(case):
    output = subprocess.check_output(['node', str(DIR / 'probe.mjs'), str(case)])
    meta, payload = output.split(b'\n', 1)
    info = json.loads(meta)
    data = {}
    for name, size in info['sizes'].items():
        data[name] = np.frombuffer(payload[:8 * size], '<f8')
        payload = payload[8 * size:]
    assert not payload
    return info, data


def channel(c, f):
    w = 2 * np.pi * f
    v = c['velocity'] * 1e6
    length = c['length'] / 1000
    fraction = c['fault'] / 100
    base = np.broadcast_to(np.eye(2, dtype=complex), (len(f), 2, 2))

    def section(z0, d):
        z = 0.8 + c['skin'] * np.sqrt(f) * 1e-3 + 1j * w * z0 / v
        y = 1e-7 + (1j + c['loss'] / 1000) * w / (z0 * v)
        gamma = np.sqrt(z * y)
        zc = np.sqrt(z / y)
        g = gamma * d
        mat = base.copy()
        mat[:, 0, 0] = mat[:, 1, 1] = np.cosh(g)
        mat[:, 0, 1] = np.sinh(g) * zc
        mat[:, 1, 0] = np.sinh(g) / zc
        return mat

    package, via = base.copy(), base.copy()
    package[:, 0, 1] = 1j * w * c['bond'] * 1e-9
    via[:, 1, 0] = 1j * w * c['via'] * 1e-12
    mat = (section(c['impedance'], fraction * length) @ package @ via @
           section(c['impedance'] + c['stepZ'], (1 - fraction) * length))
    through = 2 / (mat[:, 0, 0] + mat[:, 0, 1] / 50 + mat[:, 1, 0] * 50 + mat[:, 1, 1])
    return through * np.exp(1j * w * length / v)


def synthesize(c, data):
    rs = c['rate'] * 1e9
    f = np.fft.rfftfreq(N, 1 / (rs * SPS))
    sigma = c['rise'] * 1e-12 / 2.5631031310892
    tx_filter = np.exp(-2 * (np.pi * f * sigma) ** 2)
    s = 1j * f / rs
    pole = 1 / (1 + s / c['bandwidth'])
    lead = (1 + s / c['zero']) / (1 + s / (c['zero'] * 10 ** (c['boost'] / 20)))
    rx = pole * lead
    h = channel(c, f) * tx_filter * rx

    def invert(z):
        return np.fft.fftshift(np.fft.irfft(z))

    symbols = data['symbols']
    inner = np.where(abs(symbols) == 1, c['inner'] * symbols, symbols)
    tx = np.convolve(inner, [-c['pre'], 1 - abs(c['pre']) - abs(c['post']), -c['post']], mode='same')

    def modulate(x, response):
        pulse = np.convolve(invert(response), np.ones(SPS))[:N]
        up = np.zeros(len(x) * SPS)
        up[::SPS] = x
        return np.append(fftconvolve(up, pulse), 0.)

    target = modulate(tx, h)
    aggressor = modulate(data['aggressor'], h * s / (0.4 + s))
    grid = np.arange(len(aggressor))
    cross = np.interp(grid - c['skew'] * SPS, grid, aggressor)
    noise = np.append(fftconvolve(data['white'], invert(rx)), 0.) / np.linalg.norm(invert(pole))
    result = target + cross * 10 ** (c['coupling'] / 20) + noise * c['noise'] * 6 / c['height']
    return result, invert(h), tx, abs(channel(c, np.array([rs/2]))[0])


def waveform(c, data):
    result, impulse, tx, _ = synthesize(c, data)
    compare('impulse', impulse, data['impulse'], 1e-10)
    compare('tx', tx, data['tx'], 1e-13)
    compare('wave', result, data['wave'])
    return result


def receive(meta, data, wave):
    c = meta['config']
    symbols = data['symbols']
    start, stop, end = meta['trainStart'], meta['payloadStart'], meta['end']
    samples = np.arange(len(wave))
    t = (np.arange(len(symbols)) + data['timing']) * SPS + N / 2 + (SPS - 1) / 2
    offsets = np.arange(-2 * SPS, 2 * SPS + 1)
    observations = np.interp(t[start:stop] + offsets[:, None], samples, wave)
    gain = (observations @ symbols[start:stop]) / np.square(observations).sum(axis=1)
    mse = np.square(observations * gain[:, None] - symbols[start:stop]).mean(axis=1)
    i = np.argmin(mse)
    g = np.clip(gain[i], -100, 100)
    compare('phaseUI', offsets[i] / SPS, meta['phase'], 0)
    compare('gain', g, meta['gain'])
    observed = np.interp(t + offsets[i] + c['phase'] * SPS, samples, wave) * g
    bound = c['fullScale']
    step = bound * 2 / 2 ** c['bits']
    codes = np.clip(np.floor((observed + bound) / step), 0, 2 ** c['bits'] - 1)
    adc = (codes + 0.5) * step - bound
    compare('adc', adc, data['adc'], 1e-12)
    delay = (c['ffe'] - 1) // 2
    rows = np.arange(start, stop - delay)
    a = adc[rows[:, None] + delay - np.arange(c['ffe'])]
    b = -symbols[rows[:, None] - 1 - np.arange(c['dfe'])]
    x = np.column_stack((a, b))
    k = x.shape[1]
    target = np.r_[symbols[rows], np.zeros(k)]
    design = np.vstack((x, np.eye(k) * np.sqrt(len(rows) * c['ridge'])))
    weights = np.linalg.lstsq(design, target, rcond=None)[0]
    ffe, dfe = weights[:c['ffe']], weights[c['ffe']:]
    compare('forward', ffe, data['forward'])
    compare('feedback', dfe, data['feedback'])
    filtered = np.convolve(adc, ffe)
    history = np.r_[symbols[:stop], np.zeros(end - stop)]
    voltage = []
    for j in range(stop, end):
        out = filtered[j + delay] - dfe @ history[j - c['dfe']:j][::-1]
        voltage.append(out)
        history[j] = LEVELS[np.searchsorted([-2, 0, 2], out, side='right')]
    compare('out', np.array(voltage), data['out'])
    compare('decisions', history[stop:], data['decisions'], 0)

    def gray(seq):
        return GRAY[np.searchsorted(LEVELS, seq)]

    xor = gray(symbols[stop:end]) ^ gray(history[stop:])
    bits = np.stack((xor >> 1, xor & 1), axis=1).ravel()
    compare('bits', bits, data['bits'], 0)
    return int(bits.sum())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--cases', type=int, default=64)
    parser.add_argument('--save', action='store_true')
    args = parser.parse_args()
    errors = []
    for trial in range(args.cases):
        info, data = read(trial)
        wave = waveform(info['config'], data)
        errors.append(receive(info, data, wave))
    result = dict(cases=args.cases, numpy=np.__version__, scipy=scipy.__version__,
                  count=dict(counts), maxAbsolute=dict(maxima), bitErrors=errors)
    print(result['maxAbsolute'], result['count'])
    if args.save:
        assert args.cases == 64
        (DIR / 'summary.json').write_text(json.dumps(result, indent=2) + '\n')
