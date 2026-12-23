# Fixture de-embedding and uncertainty

`src/fixture.mjs` is a dependency-free, browser-compatible two-port calibration module. It removes known left and right fixtures from a measured network, recascades the result for a closure check, diagnoses weak transmission and ill-conditioned inversions, and propagates repeated-measurement noise into component-wise uncertainty.

The solver requires known fixture S parameters. VNA calibration, connector repeatability studies and traceable uncertainty analysis are separate measurement tasks.

## Data and orientation

### Sweep format

```js
{
  ports: 2,
  parameter: 'S',
  referenceOhm: 50,
  frequenciesHz: [1e9, 2e9],
  s: [
    [[s11Real, s11Imag], [s21Real, s21Imag], [s12Real, s12Imag], [s22Real, s22Imag]],
    // one row per frequency
  ]
}
```

The S-parameter order is `[S11,S21,S12,S22]`. Each complex number is `[real,imaginary]`. Frequencies are hertz, must contain at least two finite nonnegative points, and must increase strictly. All networks in one operation must have identical frequency arrays and identical real positive `referenceOhm` values. The module never interpolates, renormalizes, or silently reorders data.

The following equations use a port 1 to port 2 cascade.

```text
measured = leftFixture -> DUT -> rightFixture
DUT      = inverse(leftFixture) -> measured -> inverse(rightFixture)
```

The right fixture is therefore supplied in the orientation in which it appears in the measured cascade. A fixture measured in the opposite orientation must be port-flipped before it is passed to this module.

## Exports

### Functions in `src/fixture.mjs`

- `DEFAULT_FIXTURE_OPTIONS`
- `validateSParameterSweep(sweep)`
- `sParametersToAbcd(sParameters, referenceOhm, options)`
- `abcdToSParameters(matrix, referenceOhm, options)`
- `cascadeSParameterSweeps(sweeps, options)`
- `deembedFixtures(measured, leftFixture, rightFixture, options)`
- `recascadeFixtures(leftFixture, dut, rightFixture, options)`
- `propagateFixtureUncertainty(measuredSweeps, leftFixture, rightFixture, options)`

The conversion functions use flat complex ABCD arrays `[A,B,C,D]`. `sParametersToAbcd` rejects `|S21|` below `transmissionFloor`. `abcdToSParameters` rejects a conversion denominator below `determinantFloor`.

`cascadeSParameterSweeps` returns `{ sweep, diagnostics }`. Network array order is physical cascade order.

`deembedFixtures` returns `{ sweep, diagnostics, summary }`. Frequencies outside the selected band and singular points are diagnosed and omitted rather than filled with fabricated values. At least two valid points must remain. An exception caused by fewer than two valid points contains the full diagnostic array in `error.diagnostics`.

The output uses two deliberate frequency grids. `sweep.frequenciesHz`, `sweep.s`, uncertainty `mean`, and `statistics` contain only valid retained points. `diagnostics` retains one entry for every original input frequency, including omitted band-limited and singular points. Consumers must join a result point to diagnostics by `frequencyHz`, or by the diagnostic `index` against the original input sweep. They must not pair result and diagnostic arrays by their current array positions after any point has been omitted.

`recascadeFixtures` returns the same structure as `cascadeSParameterSweeps`. Comparing this sweep with the original measured sweep is the recommended closure test.

`propagateFixtureUncertainty` accepts at least two repeated measured sweeps and fixed left/right fixture sweeps. It de-embeds each repeat and summarizes the results.

```js
{
  mean,                // LaneScope sweep
  statistics,          // [frequency][S parameter]
  sampleCount,
  degreesOfFreedom,
  diagnostics
}
```

### Statistics for each frequency and matrix element

```js
{
  mean: [realMean, imaginaryMean],
  standardDeviation: [realSampleSd, imaginarySampleSd],
  standardUncertainty: [realSdOverRootN, imaginarySdOverRootN],
  confidence95: [realHalfWidth, imaginaryHalfWidth]
}
```

`confidence95` is the explicit normal approximation `1.96 * standardUncertainty`. Its small-sample coverage can differ from 95%. Real and imaginary components are summarized independently. The model omits covariance across components, frequencies and S parameters.

## Options and diagnostics

### Accepted option keys

- `transmissionFloor`, default `1e-12`
- `determinantFloor`, default `1e-12`
- `conditionLimit`, default `1e10`
- `minFrequencyHz`, default `0`
- `maxFrequencyHz`, default `Number.MAX_VALUE`

### Diagnostic fields

```js
{
  index,
  frequencyHz,
  status,
  stage,
  transmissionMagnitude,
  determinantMagnitude,
  conditionNumber,
  messages
}
```

`status` is `ok`, `out-of-band`, `ill-conditioned`, or `singular`. The condition number uses a dimensionless normalized ABCD matrix `[A,B/Z0,C*Z0,D]` and the Frobenius norm. Ill-conditioned points remain in the result so the caller can display or reject them according to its measurement policy. Singular points and out-of-band points are omitted.

The summary fields are `totalPoints`, `validPoints`, `outOfBandPoints`, `illConditionedPoints`, `singularPoints`, and `maximumConditionNumber`.

## Independent validation

Run the following commands from the project root.

```text
node --test tests/fixture.test.mjs
node validation/fixture/run.mjs <python executable>
```

The Python executable can be supplied explicitly as the first argument, or omitted to use `python` from `PATH`. The retained validation used Python `3.12.12` and scikit-rf `2.3.0`. `validation/fixture/reference.py` creates independent `skrf.Network` objects, cascades them with scikit-rf, and performs the inverse cascade with `Network.inv`. It does not import or duplicate the JavaScript matrix routines.

### Recorded comparison at 129 frequencies

- JavaScript versus scikit-rf cascade maximum complex error: `5.551284527130373e-16`
- JavaScript de-embedding versus the original DUT: `1.1102314949223175e-15`
- scikit-rf de-embedding versus the original DUT: `8.881788432164979e-16`
- JavaScript versus scikit-rf de-embedding: `9.992018750679318e-16`
- 64 repeated noisy measurements propagated through de-embedding
- 129 deliberately ill-conditioned points detected

Exact machine-readable results are in `validation/fixture/summary.json`.

## Limits

- Conversion through ABCD parameters necessarily becomes unstable as forward transmission approaches zero.
- Fixture models are treated as exact during repeated-measurement propagation. Fixture-model uncertainty requires an additional measurement model and covariance inputs.
- Frequency grids must already match. Interpolation can break passivity and causality, so it is deliberately outside this module.
- Reference impedances must match exactly. Complex or frequency-dependent port impedances are not supported.
- The module does not enforce passivity, reciprocity or causality. It preserves nonreciprocal S12/S21 data and reports numerical conditioning only.
