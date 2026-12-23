# Educational RS(544,514) transport FEC

`src/fec.mjs` is a dependency-free browser and Node.js teaching implementation of a systematic Reed–Solomon code over GF(2^10). It demonstrates communication error correction around a PAM4 link. Full Ethernet PCS functions and conformance testing are outside its scope.

## Parameter provenance and boundary

The two sources below establish the code parameters and bit ordering.

- ITU-T G.709.5 (03/2024), Figure 14 and the related formulae, is the formal reference for RS(544,514), the field polynomial `x^10+x^3+1`, and roots `alpha^0` through `alpha^29`: <https://www.itu.int/rec/dologin_pub.asp?id=T-REC-G.709.5-202403-I%21%21PDF-E&lang=e&type=items#page=40>
- IEEE P802.3bs D1.4, 119.2.4.5 and the following allocation text, is a draft. It is used here only for the stated ordering `m[k-1]` through `m[0]`, followed by `p[29]` through `p[0]`, the polynomial-basis meaning of symbol bit `i`, and bit 0 first transmission within each 10-bit symbol: <https://www.ieee802.org/3/bs/public/16_05/ofelt_3bs_03_0516.pdf#page=16>

The implementation constructs a systematic length-544, dimension-514 codeword directly from exactly 514 information symbols and 30 parity symbols. It does not choose or apply an additional shortening, padding or puncturing operation. The optional interleaver demonstrates block interleaving. It omits PCS lane distribution and alignment.

### Code parameters

```js
{
  fieldBits: 10,
  fieldOrder: 1024,
  primitivePolynomial: 0x409,
  dataSymbols: 514,
  paritySymbols: 30,
  codewordSymbols: 544,
  correctionSymbols: 15,
  firstRoot: 0,
  lastRoot: 29,
  bitsPerSymbol: 10
}
```

`0x409` is the coefficient mask for `x^10+x^3+1`. Field elements use the polynomial basis. Integer bit `i` is the coefficient of `alpha^i` for `i` from 0 through 9. `bitsToSymbols` therefore consumes bit 0 first within each group of ten bits.

## API

### Functions in `src/fec.mjs`

- `RS544_514`
- `bitsToSymbols(bits)`
- `symbolsToBits(symbols)`
- `encodeRs544(dataSymbols)`
- `rs544Syndromes(codewordSymbols)`
- `decodeRs544(receivedSymbols)`
- `classifyRs544Decode(result, expectedDataSymbols)`
- `injectBitErrors(bits, bitPositions)`
- `interleaveRs544Codewords(codewords, depth)`
- `deinterleaveRs544Codewords(interleaved)`

`encodeRs544` accepts exactly 514 integer symbols from 0 through 1023. It returns the information symbols first.

```text
m[k-1] ... m[0] p[29] ... p[0]
```

`rs544Syndromes` evaluates a 544-symbol word at `alpha^0` through `alpha^29` and returns those 30 values in root order.

`decodeRs544` uses Berlekamp–Massey error-location synthesis, a Chien search restricted to the 544 transmitted symbol positions, and a GF(2^10) Vandermonde solve for error magnitudes. The returned object includes status and error locations.

```js
{
  status,
  dataSymbols,
  codewordSymbols,
  correctedPositions,
  correctedSymbolCount,
  locatorDegree,
  syndromesBefore,
  syndromesAfter
}
```

`status` is exactly `clean`, `corrected` or `uncorrectable`. Corrected positions are zero-based indexes in the received 544-symbol array. Mathematical decoding failure is reported as `uncorrectable`. Malformed inputs throw `TypeError` or `RangeError`.

A decoder cannot determine from the received word alone whether a different valid codeword is the intended one. `classifyRs544Decode` therefore takes known original data and reports exactly `correct`, `detectedFailure` or `miscorrection`. This separates observable decoder state from externally established truth.

`injectBitErrors` flips explicit zero-based bit positions and rejects duplicates. It can be applied to `symbolsToBits(codeword)` and converted back with `bitsToSymbols`, so an arbitrary supplied bit-error stream reaches the decoder without a synthetic symbol-error shortcut.

`interleaveRs544Codewords` processes groups of at most `depth` codewords. For each group it emits symbol index 0 from every codeword, then symbol index 1 from every codeword, and so on. The result records the interleaving layout.

```js
{ depth, codewordLength: 544, blockCodewordCounts, symbols }
```

The final group may be shallower than `depth`. `deinterleaveRs544Codewords` validates the complete structure and restores the codewords.

## Validation

The following commands run the focused tests and the independent comparison.

```text
node --test tests/fec.test.mjs
node validation/fec/verify.mjs
```

`validation/fec/reference.py` is structurally independent of the JavaScript implementation. It uses direct polynomial-basis multiplication and its own generator, syndrome evaluation, locator and magnitude solver. The deterministic validation covers 33 codewords.

- 32 cases span zero through 15 symbol errors twice
- one case contains 16 symbol errors and exercises detected failure
- parity, syndromes, status, located positions and decoded-data digests are compared
- a different valid codeword is classified as a miscorrection when the expected data are supplied
- seven codewords round-trip through a depth-four teaching interleaver
- a 40-consecutive-bit burst in the interleaved stream is dispersed across four codewords and corrected

The generated `validation/fec/summary.json` is the authoritative local result. `vectors.json` and `reference.json` retain the replay inputs and independent Python outputs. The validation does not model complete PCS framing, lane markers, alignment, electrical compliance, hardware timing, resource use, power or a physical transceiver.
