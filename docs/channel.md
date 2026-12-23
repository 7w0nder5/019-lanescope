# LaneScope physical channel and TDR model

This module set models a deterministic two-port interconnect without runtime dependencies. `src/channel.mjs` is the frequency-domain network engine, `src/touchstone.mjs` is the two-port Touchstone boundary, and `src/tdr.mjs` converts uniformly sampled S parameters to time-domain pulse and TDR records and solves bounded inverse problems. All complex values are `[real, imaginary]` pairs.

## Model contract and units

A channel is `{ referenceOhm, elements }`. `referenceOhm` is the real positive S-parameter reference impedance. At least one line element is required. Elements are cascaded in array order.

| `kind` | Exact fields | Meaning |
| --- | --- | --- |
| `line` | `lengthM`, `rOhmPerM`, `lHPerM`, `gSPerM`, `cFPerM`, `skinOhmPerMPerSqrtHz`, `lossTangent` | Distributed wideband RLGC line. Length, resistance/m, inductance/m, conductance/m, capacitance/m, skin-effect coefficient and dielectric loss tangent. |
| `series` | `resistanceOhm`, `inductanceH`, `capacitanceF` | Lumped series impedance. An all-zero series element is rejected. |
| `shunt` | `conductanceS`, `capacitanceF`, `inductanceH` | Lumped shunt admittance. An all-zero shunt is exactly the identity network. |

The wideband line uses

```text
R(f) = Rdc + Rskin sqrt(f)
G(f) = Gdc + 2 pi f C tan(delta)
gamma = sqrt((R + j omega L)(G + j omega C))
```

`lineAbcd` evaluates the off-diagonal terms as `Z length sinh(gamma length)/(gamma length)` and `Y length sinh(gamma length)/(gamma length)`. That form remains defined at DC and gives an exact identity matrix for an ideal lossless line at DC. A local series expansion handles `|gamma length| < 1e-7`.

The real part of `gamma length` is limited to an absolute value of 300. A line beyond that limit throws `RangeError: Line attenuation exceeds the stable ABCD range` before the hyperbolic functions can overflow or silently produce an invalid S matrix. All public scalar inputs must be finite. Negative passive values, singular series capacitors at DC, singular shunt inductors at DC, malformed complex pairs and singular S conversion denominators are rejected.

## Exports

### Network functions in `src/channel.mjs`

- `DEFAULT_LINE_SECTION`
- `validateLineModel(model)`
- `rlgcAt(section, frequencyHz)`
- `lineAbcd(section, frequencyHz)`
- `seriesAbcd(element, frequencyHz)`
- `shuntAbcd(element, frequencyHz)`
- `cascadeAbcd(left, right)`
- `abcdToS(matrix, referenceOhm)`
- `channelPoint(model, frequencyHz)` returning `{ frequencyHz, abcd, s }`
- `sweepChannel(model, frequenciesHz)` returning `{ ports, parameter, referenceOhm, frequenciesHz, s }`

ABCD order is `[A, B, C, D]`. S order is `[S11, S21, S12, S22]`. Frequency sweeps must contain at least two nonnegative, strictly increasing frequencies.

`src/touchstone.mjs` exports `TOUCHSTONE_UNITS`, `parseTouchstone(text, { ports: 2 })`, and `writeTouchstone(data, { unit, format, precision })`. It deliberately supports only Touchstone 1.x, two-port S parameters, scalar real reference impedance, `Hz`/`KHz`/`MHz`/`GHz`, and `RI`/`MA`/`DB`. It rejects Touchstone 2.x keywords, non-S parameters, missing or repeated option lines, unsupported units/formats, malformed numeric records, negative frequencies and non-increasing frequency order. Wrapped numeric records and `!` comments are accepted.

### Writing a two-port file

```js
const data = {
  ports: 2,
  parameter: 'S',
  referenceOhm: 50,
  frequenciesHz: [1e9, 2e9],
  s: [
    [[0.1, 0.02], [0.8, -0.1], [0.8, -0.1], [0.08, 0.01]],
    [[0.12, 0.03], [0.7, -0.2], [0.7, -0.2], [0.09, 0.02]]
  ]
}
const text = writeTouchstone(data, { unit: 'GHz', format: 'RI', precision: 6 })
```

The call produces the following Touchstone text.

```text
! LaneScope two-port S parameters
# GHZ S RI R 50.0000
1.00000 0.100000 0.0200000 0.800000 -0.100000 0.800000 -0.100000 0.0800000 0.0100000
2.00000 0.120000 0.0300000 0.700000 -0.200000 0.700000 -0.200000 0.0900000 0.0200000
```

### Time-domain functions in `src/tdr.mjs`

- `TDR_WINDOWS`, with exact values `rect`, `hann`, and `blackman`
- `impulseResponse(sweep, { channel, window, riseTimeS })` returning `{ channel, sampleIntervalS, timeS, response, peak }`
- `tdrTrace(sweep, { window, riseTimeS, referenceOhm, velocityMps })` returning `{ sampleIntervalS, timeS, reflection, impedanceOhm, distanceM }`
- `invertTdr(trace, { referenceOhm, velocityMps, minTimeS, maxTimeS, guardSamples })` returning `{ timeS, distanceM, reflection, impedanceOhm, index }`
- `fitRlgc(observed, initialSection, bounds, { passes, channel })` returning `{ section, cost, evaluations, history }`

Time-domain input must start at DC, contain at least three uniformly spaced frequency points, and contain finite two-port S data. `velocityMps` is the propagation velocity used only for the one-way distance conversion `distance = time velocity / 2`. `fitRlgc` minimizes mean squared complex error over `S11`, `S21`, or both with deterministic bounded coordinate search. It supports 1 through 24 passes and reports every accepted pass, total objective evaluations and final cost.

## Complexity guard

The inverse transform is a direct deterministic Hermitian inverse DFT with `O(N^2)` time and `O(N)` storage. It is intentionally capped at 2049 one-sided samples, producing 4096 time samples. Larger inputs throw `RangeError: sweep exceeds the 2049-point browser inverse DFT limit` before allocation or trigonometric work.

### Inverse transform benchmark on Node 24.22.0

| One-sided points | Output samples | Elapsed ms |
| ---: | ---: | ---: |
| 129 | 256 | 3.19 |
| 257 | 512 | 11.03 |
| 513 | 1024 | 46.98 |
| 1025 | 2048 | 203.07 |
| 2049 | 4096 | 846.27 |

Wall-clock values are machine-dependent. `vectors.json` records the measured values for the validation run. The point limit, algorithm and numerical output are deterministic.

## Reproduction and independent evidence

Run these commands from the repository root in a working copy.

```text
node --test tests/channel*.test.mjs
node validation/line/generate.mjs
python validation/line/reference.py --vectors validation/line/vectors.json --output validation/line/reference.json --ngspice <executable>
node validation/line/check.mjs
```

The recorded run used Node 24.22.0, Python 3.12.12 and ngspice 41. Python independently recomputed the complex RLGC square root, hyperbolic propagation, ABCD cascade and S conversion with `cmath`. Its maximum complex difference from JavaScript over 31 points from 1 MHz through 3 GHz was `2.4414886174476437e-11`.

ngspice independently represented the same 100 mm frequency-independent RLGC line as 1024 symmetric T sections driven and terminated in 50 ohms. Its maximum complex `S11`/`S21` difference from the exact distributed line was `1.3622661472882384e-4`. The maximum frequency-grid difference was `7.152557373046875e-7 Hz`. The checker enforces respective limits of `1e-10`, `2e-4`, and `1 Hz`.

`validation/line/vectors.json` contains the deterministic JavaScript inputs/results, TDR inversion, bounded fit result and inverse-DFT timing record. `reference.json` contains the independent Python and ngspice results without local executable paths. `summary.json` contains the pass decision, exact portable command templates, tool versions, numerical results and SHA-256 hashes for every source, test and validation script in this module.

The ngspice ladder approximates a continuous line with a finite number of lumped sections. `src/mixed.mjs` handles four-port single-ended files and the explicit conversion to differential and common modes. Per-port impedances, preconverted mixed-mode files, noise records and Touchstone 2.x are outside the scope of the readers.
