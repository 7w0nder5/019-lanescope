# LaneScope · PAM4 serial link lab

**[Open the lab ↗](https://7w0nder5.github.io/019-lanescope/?lang=en#eye)** · [v1.0.0 ZIP](https://github.com/7w0nder5/019-lanescope/releases/tag/v1.0.0) · [Checks](https://github.com/7w0nder5/019-lanescope/actions) · [中文](README.md)

Open the eye diagram and check the Bit errors column below it. The default simulation sends 8,192 bits over a 370 mm backplane. Slicing the ADC output gives **1,405 errors**. Feedforward equalization (FFE) cuts that count to **33**. Adding decision feedback (DFE) leaves **11**.

[![ADC and equalized eyes for a 26.5625 GBd PAM4 frame](docs/overview.png)](https://7w0nder5.github.io/019-lanescope/?lang=en#eye)

## One symbol every six clocks

The [streaming equalizer](fpga/README.md) starts multiplying the next symbol’s feedforward terms while it finishes the previous symbol’s feedback sum. With one multiplier, the initiation interval falls from ten clocks to six. The change costs 30 logic cells. The post-route estimate drops from 21.63 to 19.98 MHz, still above the 12 MHz target. Two simulation runs each checked 167,963 outputs, including stalls and resets. The bitstream is ready for a board test. No board measurements are available.

In [UART frame replay](https://7w0nder5.github.io/019-lanescope/telemetry.html?lang=en), select Insert E5 and clear the checkbox. Frame 1, the second packet, reappears. Its first 24 bytes still pass CRC-16 even though the Q8 value contradicts the recorded Gray decision.

The full decoder checks both fields. Across 211,712 single-edit trials on 32 simulated streams, it rejected every altered record and recovered the next complete packet every time. [Counts](fpga/transport.json) · [Offline demo](docs/telemetry.html)

The [24-byte diagnostic frame](fpga/summary.md) fits inside the next training window. At 12 MHz the simulated TX frame period drops from 42.235 ms to 1.024 ms with the same equalizer. The tracked version adds a sequence number and a transport check within the 24 bytes, retaining error and saturation counts, the first fault and a CRC-32 of all payload records. Keep the 4,104-byte mode for per-symbol traces. Run `python -B fpga/summary.py` to replay synthetic cases.

## Changing the channel

The [tap reuse experiment](fpga/transfer.json) used four seeds on each of 15 destination paths. Transferred taps produced 682 simulated bit errors across 60 frames. Retraining on the new path cut the total to 648, though it increased errors on 24 individual frames. Run `python -B fpga/stream.py` for the offline RTL regression.

The [insertion loss model](fpga/channels.json) uses 1,000 low-frequency samples from each of 17 IEEE 802.3 paths for fitting and another 1,000 high-frequency samples per path for testing. Adding a square-root term lowers median RMSE across 16 cable paths from 3.648 to 0.356 dB while peak absolute backplane error rises from 3.420 to 4.414 dB. Insertion loss is measured, receiver errors are simulated.

### Extending the trace to 600 mm

Run `node --test tests/feedback-crossover.test.mjs` to print [the results for six trace lengths](tests/feedback-crossover.test.mjs).

All six runs use the same 8,192 bits at the same rate. At 370 mm, feedback saves 22 errors over FFE alone. Set Trace length to 600 mm and the count rises from 1,418 with FFE to 1,513 with feedback, an extra 95 errors. The oracle column uses the known transmitted symbols for diagnosis.

For the 370 mm row, suppose the **BER threshold is 0.001**. Feeding the receiver the correct symbol history yields 7 errors, or 0.0008545. Feeding back its own decisions gives 11 errors, or 0.001343. That one change takes the frame from below the threshold to above it.

Open [Symbol trace](https://7w0nder5.github.io/019-lanescope/?lang=en#trace) to inspect the first error, then [Burst errors](https://7w0nder5.github.io/019-lanescope/?lang=en#bursts) to compare the two histories. The threshold is an exercise. A finite frame leaves uncertainty about long-run error rates.

## Run your own experiment

The [hosted lab](https://7w0nder5.github.io/019-lanescope/?lang=en) and the current [source archive](https://github.com/7w0nder5/019-lanescope/archive/refs/heads/main.zip) include **58 bilingual instruments and 47 presets**. Extract the source and open `docs/index.html` for the current offline lab. The original v1.0.0 ZIP contains 56 instruments. Both run locally without a server.

Select ADC, FFE or FFE + DFE to update the eye, counts and highlighted table row together. Blue markers show positive eye heights at 0 UI. Use Raw bins to turn off smoothing and trace overlays.

Links can restore [short-jumper receivers](https://7w0nder5.github.io/019-lanescope/?lang=en#jump/compare) and [channel 50895, first payload](https://7w0nder5.github.io/019-lanescope/?lang=en#replay?channel=50895&replica=0). Reports exported from Validation contain the record and its selections. They omit active board settings and the names of imported files.

- Click the experiment name in Controls to load a preset. Press `/`, type a name or number, then use ↑ ↓ and Enter to open an instrument. On mobile, tap Tune to open Controls.
- Click a chart to pin a cursor, use arrow keys to move it and Esc to release it. Hold Shift for larger steps.
- Save a snapshot, change one setting and inspect the change in physical-link DFE BER. Restore A to replay the saved settings. A new preset disconnects an imported network.
- Export a standalone report for the current chart and a JSON project for the physical settings. Keep imported Touchstone data separately. Reloading resets the lab.

| Experiment | What to inspect |
| --- | --- |
| [Time-domain reflectometry](https://7w0nder5.github.io/019-lanescope/?lang=en#tdr) | Move the impedance step, then compare the reflection delay and the nominal two-way travel time. [Line model](docs/channel.md) |
| [CTLE](https://7w0nder5.github.io/019-lanescope/?lang=en#ctle) | Increase boost and check the noise budget as well as the eye. |
| [Timing](https://7w0nder5.github.io/019-lanescope/?lang=en#timing) | Add a frequency offset. Compare fixed and decision-directed clocks. |
| [Tuning](https://7w0nder5.github.io/019-lanescope/?lang=en#optimize) | Fit 30 layouts on the first 70% of training. Select on the training tail, refit, then score the payload. |
| [Sequence detection](https://7w0nder5.github.io/019-lanescope/?lang=en#sequence) | Compare Viterbi and bitwise BCJR on a 16-state target. Use the calibration plot to check the likelihood model. |
| [LLR calibration](https://7w0nder5.github.io/019-lanescope/?lang=en#calibration) | Decode the prefix separately, freeze the selected scale and score the suffix. On the default backplane, scaling by 1.4142 lowers suffix GMI from 1.99076 to 1.99046 bit/UI. |
| [Scale transfer](https://7w0nder5.github.io/019-lanescope/?lang=en#transfer?channel=705) | Replay two independently generated frames on the same simulated channel. Compare the five costly errors on channel 705 with [channel 628](https://7w0nder5.github.io/019-lanescope/?lang=en#transfer?channel=628). |
| [Coded frame](https://7w0nder5.github.io/019-lanescope/?lang=en#coding) | Send eight RS(544,514) words through the physical model. Compare the 43,520 wire bits with the 41,120 recovered information bits. |
| [Measured channels](https://7w0nder5.github.io/019-lanescope/?lang=en#field) | Inspect 17 through paths from two public measurement sets. Only the S-parameters come from measurements. |
| [Link to RTL](https://7w0nder5.github.io/019-lanescope/?lang=en#cosim) | Compare fixed-point output and Gray decisions on 294,912 payload symbols, including 21,323 cycles of backpressure. |

## Reusing the LLR scale on a second frame

Fit a positive scale s to the known payload on frame 1. On frame 2 the receiver retrains, then applies s raised to an exponent chosen on 256 design channels. The selected exponent of 0.75 shrinks the scale toward one. On 512 held-out channels, mean empirical GMI increased by 0.004847 bit/UI over unit scaling. The stratified paired 95% interval was [0.003814, 0.005880]. Of those channels, 324 improved, 111 declined and 77 tied. Positive scaling preserves all hard decisions.

Against direct transfer of s, the interval was [−0.000029, 0.000652]. It spans zero, so the data leave the advantage over direct transfer unresolved. These are synthetic, fixed-channel frame pairs. Use `node tools/lab.mjs transfer 705` to inspect the loss by bit and `node validation/transfer.mjs` to replay all 1,536 frames against the [archive](validation/transfer.json).

## Reproduce the feedback studies

The [feedback model](https://7w0nder5.github.io/019-lanescope/?lang=en#markov) isolates one postcursor. In case 11949, known history predicts a BER of 0.0002948. Actual feedback has a stationary BER of 0.001178. Once a burst starts, it reaches at least eight symbols with probability 0.1334. This separate example is independent of the backplane above.

The [ten-hour run](https://7w0nder5.github.io/019-lanescope/?lang=en#endurance) solves each model by stationary balance and renewal analysis. A separate five-hour control covers a disjoint seed range. Their wall times overlap. Each minute records cumulative bins and three examples per worker. JavaScript and a Python 16-state calculation revisit the saved examples. The total counts model evaluations. [Minute audit](validation/audit.json) · [Python comparison](validation/reference.json)

The [paired study](https://7w0nder5.github.io/019-lanescope/?lang=en#study) covers 131,072 simulated channels in 128 equally weighted strata. Two independent payloads per channel yield 1,073,741,824 bits per receiver path. Uncertainty estimates average the two payloads first, retaining the channel as the sampling unit. A second pass in reverse order checks repeatability and contributes no additional observations.

In the [DFE vs FFE comparison](https://7w0nder5.github.io/019-lanescope/?lang=en#contrast), DFE saved 953,500 errors across 56,277 channels and added 1,112,345 across 26,358 channels. Feedback helped more channels than it hurt, yet the total error count increased.

[![Paired receiver results by channel loss](docs/media/study-en-1440.png)](https://7w0nder5.github.io/019-lanescope/?lang=en#study)

**Range and precision in 16-bit taps.** Six elaborations of the same RTL ran for a combined 4,252,397,856 simulated cycles. Twelve fractional bits gave the fewest errors on the selection set. On held-out channels it saved 1,355,408 bit errors against the default 14, concentrated in frames where the 14-bit fraction clipped at least one tap. The gap against ten fractional bits was only 157 errors and its interval includes zero. [Compare 12 vs 14 by clipping](https://7w0nder5.github.io/019-lanescope/?lang=en#pairs) · [Inspect 12 vs 10](https://7w0nder5.github.io/019-lanescope/?lang=en#pairs?formatA=12&formatB=10) · [Explore tap precision](https://7w0nder5.github.io/019-lanescope/?lang=en#precision) · [Cycle checks](docs/precision.md) · [Paired differences](validation/precision/comparison.json)

An independent Python, SciPy and C++ replay regenerated all 262,144 frames from channel IDs. Only one of 4,194,304 fields differed. On channel 50895, payload 0, two Viterbi paths give 1,064 and 1,062 bit errors. Exact integer metrics prove both minimize the same cost. [Break the tie](https://7w0nder5.github.io/019-lanescope/?lang=en#tie) by perturbing one observation. [Raw comparison](validation/population/summary.json) · [Proof](validation/population/exact.py)

Open [Trial replay](https://7w0nder5.github.io/019-lanescope/?lang=en#replay), enter channel 27, select payload 0 and apply it. The CLI command below reconstructs the same record from its channel and payload IDs. [Raw rows](validation/paired/paired.csv.gz) · [Column names](validation/paired/record.json) · [Summary](validation/paired/summary.json)

## Command line

Use Node.js 22 or later. No npm dependencies. Choose a fresh directory for each export.

```sh
node tools/lab.mjs list
node tools/lab.mjs run backplane --coded --tune --out first
node tools/lab.mjs capture first/capture.lsc
node tools/lab.mjs model 11949
node tools/lab.mjs trial 27 0
npm test
node tools/build.mjs
node validation/audit.mjs
node validation/paired/audit.mjs
node validation/precision/audit.mjs
node tools/check.mjs
```

`first` contains project settings, metrics, a per-symbol CSV, a binary ADC recording, S2P data and both floating and fixed-point taps. `capture` slices the recorded samples with zero threshold offset. For a four-port input, check the pinout before selecting the near and far pairs.

```sh
node tools/lab.mjs run backplane --s4p P1TX1_P2RX1.s4p --order "13|24"
node tools/lab.mjs deembed assembly.s2p left.s2p right.s2p dut
```

The public [TE Connectivity backplane](https://www.ieee802.org/3/100GCU/public/ChannelData/TEC_11_0512/shanbhag_02_0511.pdf) and [Amphenol cable](https://www.ieee802.org/3/ck/public/adhoc/mar04_20/matoglu_3ck_adhoc_01_030420.pdf) examples use ports 1 and 3 at the near end, 2 and 4 at the far end. See [source archives and replay settings](docs/measurements.md), [formats](docs/formats.md), [methods](docs/methods.md) and [validation commands](docs/validation.md) for details.

LaneScope is a teaching model. The measured-channel payloads, clocks and receivers are simulated. The RTL checks cover cycle-level comparisons, specific control and counter properties, and synthesis. Timing closure, power, physical BER and standards compliance require bench or device-specific work.
