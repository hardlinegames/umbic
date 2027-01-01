# AGENTS.md - UMBIC

UMBIC (Unique Machine-Based Identifying Code) is an offline identifier format.
A 160-bit code combines a nanosecond timestamp, a machine fingerprint, a
process-local instance tag, a sequence counter, and a checksum. It needs no
network, no registry, and no configuration.

Read [DESIGN.md](DESIGN.md) before changing the format or the generator.

## Stack

- TypeScript (strict, ESM), Node 24+
- Runtime: Node built-ins only, zero dependencies
- Tests: `node --test` with native TypeScript type stripping
- CLI: `src/cli.ts`; package entry: `src/index.ts`

## Layout

```
src/base32.ts    Crockford Base32 codec
src/crc8.ts      CRC-8/ATM checksum
src/machine.ts   machine facts, normalization, machine tag
src/umbic.ts     layout, codec, clock, generator
src/cli.ts       command line interface
test/            node:test suites
DESIGN.md        normative v1 specification and test vectors
```

## Commands

```
npm install
npm run check    # typecheck src and tests
npm test         # node --test
npm run build    # emit dist/ (JS + .d.ts)
npm run cli -- --help
```

## Rules

- The v1 layout, bit sizes, machine-tag material, CRC, and Base32 alphabet are
  frozen. Change them only with a new version nibble and a DESIGN.md update.
- DESIGN.md and the code must match. Never edit v1 test vectors silently.
- `encodeUmbic` is deterministic. `decodeUmbic` checks the checksum first and
  rejects unknown versions.
- The generator guarantee is strict per instance. Cross-process and
  cross-machine uniqueness is probabilistic; never claim more.
- Raw machine facts stay local. Never print raw machine IDs.
- No runtime dependencies.
