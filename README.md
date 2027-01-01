# UMBIC

**Unique Machine-Based Identifying Code** - offline, locally unique identifiers built from machine facts and a nanosecond clock.

![status](https://img.shields.io/badge/status-v0.1%20draft-c8f169)
![node](https://img.shields.io/badge/node-%3E%3D24-c8f169)
![runtime dependencies](https://img.shields.io/badge/runtime%20deps-0-c8f169)

UMBIC needs no network, no database, and no assigned worker ID. Each generator combines the local wall clock in nanoseconds, a fingerprint of the machine (OS, OS version, architecture, machine ID, hostname), a random per-process instance tag, a per-call sequence counter, and a checksum. One generator never repeats a code, even when the clock stalls or moves backwards.

Example from the v1 test vectors:

```
3DCJ-WNYZ-87RQ-JYEF-WFC5-SMAT-3CP3-28Y1
```

Canonical form: `3DCJWNYZ87RQJYEFWFC5SMAT3CP328Y1`

## Format at a glance

| Bits | Field        | Purpose                                                   |
| ---: | ------------ | --------------------------------------------------------- |
|    4 | Version      | Format version, currently `1`                             |
|   48 | Machine tag  | Truncated SHA-256 of normalized machine facts             |
|   64 | Timestamp    | Local wall-clock nanoseconds since the Unix epoch         |
|   24 | Instance tag | Random per generator                                      |
|   12 | Sequence     | Counter for equal or backwards clock readings             |
|    8 | Checksum     | CRC-8/ATM over the first 152 bits                         |
| 160  | 32 characters| Crockford Base32, uppercase                               |

The full, normative definition with pseudocode and test vectors is in [DESIGN.md](DESIGN.md).

## Quick start

```bash
npm install
npm run check
npm test
npm run build
npm run cli -- --help
```

Requires Node.js 24 or newer.

## CLI

```bash
node src/cli.ts                       # one code, hyphenated for display
node src/cli.ts --raw --count 3       # canonical 32-character codes
node src/cli.ts inspect <code>        # version, tags, timestamp, sequence, checksum
node src/cli.ts verify <code>         # exit 0 if valid, 1 if not
node src/cli.ts machine               # detected facts and machine tag; never prints the raw machine ID
```

After `npm run build`, `dist/cli.js` is the package `umbic` binary.

## Library

```ts
import {
  createGenerator,
  decodeUmbic,
  verifyUmbic,
} from '@hardlinegames/umbic';

const generator = createGenerator();
const code = generator.next();              // canonical, 32 characters
const display = generator.nextFormatted();  // hyphenated display form

const decoded = decodeUmbic(code);
// decoded.version, decoded.machineTag, decoded.timestampNs, decoded.timestampIso, ...

verifyUmbic(code); // true
```

Exports: `createGenerator`, `generateUmbic`, `encodeUmbic`, `decodeUmbic`, `verifyUmbic`, `formatUmbic`, `formatTimestampNs`, `deriveMachineTag`, `detectMachineInfo`, `systemClockNs`, `UmbicError`, `UmbicGenerator`, and the related types.

For deterministic tests, inject the inputs:

```ts
const generator = createGenerator({
  machineInfo: {
    osFamily: 'linux',
    osVersion: '6.8.0-umbic-test',
    arch: 'x64',
    machineId: 'umbic-test-machine-id',
    hostname: 'umbic-test-host',
  },
  clock: () => 1_700_000_000_123_456_789n,
  instanceTag: 0xa1b2c3,
  sequenceBase: 0x123,
});
generator.next(); // 3DCJWNYZ87RQJYEFWFC5SMAT3CP328Y1
```

## Guarantees and limits

- **Per generator instance: strict.** No `(timestamp, sequence)` pair repeats, even under a stalled, equal, or backwards clock. Sequence overflow borrows one nanosecond.
- **Across processes on one machine: probabilistic.** A collision needs the same nanosecond, the same 24-bit instance tag, and the same 12-bit sequence value: at most 2^-36 per pair of calls that share a timestamp.
- **Across machines: probabilistic.** A collision also needs the same 48-bit machine tag.
- **Not a security token.** Codes are predictable. They carry a checksum, not a signature. Do not use them as secrets or access tokens.
- **Not anonymous.** The 48-bit machine tag is a linkable fingerprint and the timestamp is visible. Raw machine facts stay local.
- **Timestamp range:** 64 bits of nanoseconds end at 2554-07-21T23:34:33.709551615Z. The generator fails instead of wrapping.
- **Machine tag changes** when hashed facts change, for example after an OS update or hostname change.
- **Node.js clock:** the reference uses the monotonic `performance` clock anchored to the wall clock, so timestamps have sub-millisecond resolution, not true nanosecond resolution. Uniqueness does not depend on timestamp accuracy.

## Status

Version 0.1.0: UMBIC v1 specification and TypeScript reference implementation. Ports, persistence across restarts, and optional formats are not built yet.

## Project structure

```
DESIGN.md       normative v1 specification and test vectors
src/            TypeScript reference implementation
src/cli.ts      umbic command line interface
test/           node:test suites
AGENTS.md       notes for contributors and coding agents
CHANGELOG.md    release notes
```
