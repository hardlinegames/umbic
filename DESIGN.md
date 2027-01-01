# UMBIC v1 Specification

- Status: draft, reference implementation 0.1.0
- Code size: 160 bits, printed as 32 Crockford Base32 characters
- Version field: 1
- Machine domain: `umbic.machine.v1`

## 1. Purpose

UMBIC (**Unique Machine-Based Identifying Code**) generates identifiers offline on one
machine. It needs no network, no central registry, no database, and no assigned worker ID.

The design goal is **local uniqueness**: a generator instance never emits the same code
twice. It keeps that guarantee when the clock returns the same nanosecond, stalls, or
moves backwards. Across processes and machines, uniqueness is probabilistic and rests on
the field sizes in this document.

A code combines:

- the machine's local wall-clock time as nanoseconds since the Unix epoch,
- a 48-bit fingerprint of the machine (OS, OS version, architecture, machine ID, hostname),
- a random 24-bit instance tag per generator,
- a random 12-bit sequence base and a 12-bit sequence counter,
- an 8-bit checksum.

## 2. Non-goals

- **Not a secret or credential.** Codes are predictable. Never use them as passwords,
  session tokens, or signatures.
- **Not a global registry.** No authority reserves codes. Global uniqueness is probabilistic.
- **Not anonymous.** The machine tag is a linkable pseudonymous fingerprint, and the
  timestamp is visible. Raw machine facts stay local.
- **Not a hardware serial.** The machine tag changes when hashed facts change, for example
  after an OS update or hostname change.

## 3. Code layout

A code is a 160-bit unsigned value. Bit 0 is the most significant bit and is transmitted first.

| Bits    | Width | Field | Description                                          |
| ------- | ----: | ----- | ---------------------------------------------------- |
| 0–3     |     4 | `V`   | Version. Must be `1` for this specification.         |
| 4–51    |    48 | `M`   | Machine tag, big-endian.                             |
| 52–115  |    64 | `T`   | Timestamp: local wall-clock ns since the Unix epoch. |
| 116–139 |    24 | `I`   | Instance tag of the generator.                       |
| 140–151 |    12 | `S`   | Sequence counter.                                    |
| 152–159 |     8 | `C`   | Checksum over bits 0–151.                            |

The value is stored as 20 bytes in network byte order. Byte 19 is the checksum over bytes 0–18.

### Text form

- Alphabet: Crockford Base32, uppercase: `0123456789ABCDEFGHJKMNPQRSTVWXYZ`.
  The letters `I`, `L`, `O`, and `U` are not in the alphabet.
- Canonical form: 32 characters, no separators (160 bits / 5 bits per character, no padding).
- Display form: eight groups of four characters separated by hyphens (`XXXX-XXXX-...`).
- Decoding accepts lowercase, hyphens, ASCII whitespace, and the Crockford aliases
  `I` and `L` -> `1`, `O` -> `0`. `U` is invalid. The Crockford check symbol is not used;
  UMBIC uses its own CRC-8.

## 4. Algorithm sequence

The generator runs seven stages. Stages 1–4 run once when a generator is created.
Stages 5–7 run for every code.

### Stage 1 — Gather

Read these facts:

- `now`: current local wall-clock time as nanoseconds since the Unix epoch.
- `osFamily`: OS family, for example `linux`, `macos`, `windows`.
- `osVersion`: OS release/version string.
- `arch`: CPU architecture, for example `x64`, `arm64`.
- `machineId`: persistent local machine ID (see 4.1), or empty if unavailable.
- `hostname`: local hostname.

### Stage 2 — Normalize

Apply these steps in order to each fact:

1. Unicode NFC.
2. Delete every U+0000.
3. Remove leading and trailing whitespace.
4. Lowercase (locale-independent, Unicode default case conversion).
5. Encode as UTF-8.

"Local wall-clock time" means the reading of the machine's clock. The time zone is not part
of the code and has no effect on the epoch-based timestamp.

### Stage 3 — Machine tag

```
parts    = ["umbic.machine.v1", osFamily, osVersion, arch, machineId, hostname]
material = parts[0] || 0x00 || parts[1] || 0x00 || parts[2] || 0x00 ||
           parts[3] || 0x00 || parts[4] || 0x00 || parts[5]
digest   = SHA-256(material)
M        = big-endian uint48(digest[0..5])
```

Parts 1–5 are normalized (Stage 2). There is no NUL before the first part and no trailing NUL.

The reference implementation reads `osVersion` from `os.release()`, `arch` from `os.arch()`,
and `hostname` from `os.hostname()`.

#### 4.1 Machine ID sources

These sources are recommendations; the resulting factor is normalized like every other text field.

| Platform | Source                                                                  |
| -------- | ----------------------------------------------------------------------- |
| Linux    | `/etc/machine-id`, fallback `/var/lib/dbus/machine-id`                   |
| macOS    | `IOPlatformUUID` from `ioreg -rd1 -c IOPlatformExpertDevice`             |
| Windows  | `MachineGuid` from `HKLM\SOFTWARE\Microsoft\Cryptography`                |
| Other    | empty string                                                             |

If no source is available, `machineId` is the empty string. The tag still derives from the
other facts.

### Stage 4 — Seed the generator

Draw from the operating system's CSPRNG:

- `I`: 24 random bits (3 bytes).
- `S_base`: 12 random bits (2 bytes masked with `0x0FFF`).

Set state `started = false`, with `T_last` and `S` uninitialized. The sequence base and
instance tag are fixed for the lifetime of the generator.

### Stage 5 — Tick the logical clock

For each code, with `clock()` returning `now` in epoch nanoseconds:

```
if now < 0 or now > 2^64 - 1:
    fail CLOCK_OUT_OF_RANGE

if not started or now > T_last:
    T_last  = now
    S       = S_base
    started = true
else:
    S = S + 1
    if S > 4095:
        if T_last == 2^64 - 1:
            fail CLOCK_OUT_OF_RANGE
        T_last = T_last + 1
        S      = 0

emit T = T_last, S = S
```

The emitted pair `(T, S)` is strictly greater, in lexicographic order, than the previous
pair. A generated code uses the emitted values, not the raw clock value.

### Stage 6 — Pack and seal

```
prefix = (V << 148) | (M << 100) | (T << 36) | (I << 12) | S     // 152 bits, V = 1
bytes[0..18] = prefix as 19 big-endian bytes
bytes[19]    = CRC-8/ATM(bytes[0..18])
```

CRC-8/ATM parameters: polynomial `0x07`, initial value `0x00`, no input reflection, no
output reflection, xorout `0x00`. Check value for the ASCII bytes `123456789` is `0xF4`.

### Stage 7 — Encode

Encode the 20 bytes as 32 Crockford Base32 characters, most significant bit first,
5 bits per character. `32 * 5 = 160`, so there is no padding.

### Decoding

1. Normalize the text form (see section 3) and check for exactly 32 valid characters.
2. Decode Base32 to 20 bytes.
3. Verify `bytes[19] == CRC-8/ATM(bytes[0..18])` and reject on mismatch.
4. Read `V`. Reject any version other than 1.
5. Extract `M`, `T`, `I`, and `S` from the 152-bit prefix.

A decoder returns an error for invalid length, invalid characters, a checksum mismatch, or
an unsupported version. A verifier returns `false` for all of these.

## 5. Generator state and guarantees

State is one tuple per generator: `T_last`, `S`, `started`, plus the fixed `M`, `I`,
`S_base`, and the clock.

### 5.1 One generator: strict

Inside one generator, emitted `(T, S)` pairs increase strictly. Stage 5 either moves to a
strictly larger timestamp or increments the sequence within the same timestamp; sequence
overflow moves to the next timestamp with `S = 0`. No pair repeats. This holds for any
clock value in range, including equal, stalled, and backwards readings.

Because `(T, S)` never repeats and `M` and `I` are fixed, codes from one generator never
repeat.

### 5.2 Across processes on one machine: probabilistic

Two independent generators on one machine use different `(I, S_base)` pairs. A collision
between two of their codes requires all of:

- the same timestamp `T` (same logical nanosecond),
- the same 24-bit instance tag `I` (probability 2^-24),
- the same 12-bit sequence value `S` (at most 2^-12 for a pair of calls).

The probability for a given pair of calls that share a timestamp is therefore at most
2^-36 (about 1.5 × 10^-11). This assumes a working OS CSPRNG and independent generators.
It is not a hard guarantee; two processes do not coordinate.

### 5.3 Across machines: probabilistic

A cross-machine collision additionally requires the same 48-bit machine tag `M`. Derived
from SHA-256, the tag behaves like a random 48-bit value for distinct machine facts.

- Pairwise tag collision probability: 2^-48.
- Probability that any two among N machines share a tag: about N(N-1) / (2 × 2^48).
  For N = 1,000,000 this is about 0.18%. A tag collision alone does not collide codes;
  the timestamp, instance tag, and sequence must also match.

### 5.4 Limits

- **No persistence.** State lives in memory. A restarted process gets new random `I` and
  `S_base`, so it falls under 5.2, not under the strict 5.1 guarantee.
- **Machine tag drift.** OS updates, kernel updates, hostname changes, or machine ID changes
  produce a new `M`. Codes stay unique; they just move to a new namespace.
- **Timestamp range.** `T` is an unsigned 64-bit nanosecond count and ends at
  2554-07-21T23:34:33.709551615Z. The generator fails instead of wrapping.
- **Clock accuracy.** Uniqueness depends on the logical clock rule, not on clock accuracy.
  The Node.js reference clock is anchored to `performance.timeOrigin` and advanced by the
  monotonic `performance.now()`, so it is wall-clock-anchored with sub-millisecond
  resolution, not exact nanosecond resolution.
- **Monotonic state is not thread-shared.** In JavaScript, one generator is synchronous in
  one isolate. Do not share one generator across worker threads; create one per isolate.

## 6. Security and privacy

- UMBIC is an identifier format, not a cryptographic authentication scheme. Anyone can
  create valid codes with any machine facts and timestamp.
- Raw machine facts are never encoded. Only the 48-bit machine tag appears. The tag is
  still a pseudonymous, linkable fingerprint; changing machine facts changes it.
- The timestamp reveals local wall-clock time at generation.
- The checksum detects accidental typos and truncation. It is not a MAC and does not stop
  deliberate forgery.
- The 24-bit instance tag and 12-bit sequence base come from the OS CSPRNG. Together they
  are 36 bits of collision-avoidance randomness, not a security boundary.

## 7. Versioning

- The version field `V` is 4 bits. This document defines `V = 1`; values 2–15 are reserved.
- Any change to the layout, field widths, normalization, machine-tag formula, checksum, or
  encoding requires a new `V` and a new specification version. Decoders reject unknown versions.
- The machine-tag domain string carries its own suffix (`umbic.machine.v1`) because `M` is
  also used outside full codes.

## 8. Test vectors

Fixed machine facts:

| Field       | Value                  |
| ----------- | ---------------------- |
| `osFamily`  | `linux`                |
| `osVersion` | `6.8.0-umbic-test`     |
| `arch`      | `x64`                  |
| `machineId` | `umbic-test-machine-id` |
| `hostname`  | `umbic-test-host`      |

Machine tag: `M = 0xb592e57df41f` (48 bits, hexadecimal).

### Vector 1 — basic code

Payload: `V = 1`, `M = 0xb592e57df41f`, `T = 1700000000123456789`
(`2023-11-14T22:13:20.123456789Z`), `I = 0xa1b2c3`, `S = 291` (`0x123`).

| Output         | Value                                |
| -------------- | ------------------------------------ |
| Checksum       | `0xC1`                               |
| Canonical code | `3DCJWNYZ87RQJYEFWFC5SMAT3CP328Y1`   |
| Display code   | `3DCJ-WNYZ-87RQ-JYEF-WFC5-SMAT-3CP3-28Y1` |

### Vector 2 — sequence overflow

Generator seeded with `M = 0xb592e57df41f`, `I = 0xa1b2c3`, `S_base = 4094`, and a clock
that constantly returns `T = 1700000000123456789`.

| Call | Emitted `(T, S)`                  | Canonical code                       |
| ---- | --------------------------------- | ------------------------------------ |
| 1    | `(1700000000123456789, 4094)`     | `3DCJWNYZ87RQJYEFWFC5SMAT3CP3ZZGA`   |
| 2    | `(1700000000123456789, 4095)`     | `3DCJWNYZ87RQJYEFWFC5SMAT3CP3ZZRD`   |
| 3    | `(1700000000123456790, 0)`        | `3DCJWNYZ87RQJYEFWFC5SMBA3CP3003B`   |
| 4    | `(1700000000123456790, 1)`        | `3DCJWNYZ87RQJYEFWFC5SMBA3CP300BC`   |

### Check value

`CRC-8/ATM("123456789") = 0xF4`.

## 9. Open items for later versions

Nothing below is part of v1:

- Persisted guard state for cross-restart coordination on one machine.
- Optional machine-tag profiles (for example a stable namespace that excludes OS version).
- Native nanosecond realtime clocks in the reference implementation.
- Additional language ports that reuse the v1 test vectors.
