import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeBase32, encodeBase32 } from '../src/base32.ts';
import { crc8 } from '../src/crc8.ts';
import {
  UmbicError,
  createGenerator,
  decodeUmbic,
  deriveMachineTag,
  detectMachineInfo,
  encodeUmbic,
  formatTimestampNs,
  formatUmbic,
  generateUmbic,
  verifyUmbic,
  type GeneratorOptions,
  type MachineInfo,
  type UmbicErrorCode,
} from '../src/index.ts';

const VECTOR_INFO: MachineInfo = {
  osFamily: 'linux',
  osVersion: '6.8.0-umbic-test',
  arch: 'x64',
  machineId: 'umbic-test-machine-id',
  hostname: 'umbic-test-host',
};

const T0 = 1_700_000_000_123_456_789n;
const U64_MAX = (1n << 64n) - 1n;
const MACHINE_TAG = 0xb592e57df41fn;
const VECTOR_CODE = '3DCJWNYZ87RQJYEFWFC5SMAT3CP328Y1';
const VECTOR_FORMATTED = '3DCJ-WNYZ-87RQ-JYEF-WFC5-SMAT-3CP3-28Y1';

function expectUmbicError(fn: () => unknown, code: UmbicErrorCode): void {
  assert.throws(fn, (error: unknown) => error instanceof UmbicError && error.code === code);
}

function fieldsOf(code: string): [bigint, number] {
  const decoded = decodeUmbic(code);
  return [decoded.timestampNs, decoded.sequence];
}

test('CRC-8/ATM matches its check value', () => {
  assert.equal(crc8(new TextEncoder().encode('123456789')), 0xf4);
});

test('Base32 round-trips 20 bytes with the Crockford alphabet', () => {
  const bytes = Uint8Array.from({ length: 20 }, (_, index) => (index * 37 + 11) & 0xff);
  const encoded = encodeBase32(bytes);
  assert.equal(encoded.length, 32);
  assert.match(encoded, /^[0-9A-HJKMNP-TV-Z]{32}$/);
  assert.deepEqual(decodeBase32(encoded), bytes);
  assert.throws(() => decodeBase32('U'.repeat(32)), RangeError);
});

test('machine tag matches test vector 1 and normalized facts are equivalent', () => {
  assert.equal(deriveMachineTag(VECTOR_INFO), MACHINE_TAG);
  assert.equal(
    deriveMachineTag({ ...VECTOR_INFO, osFamily: ' LINUX ', hostname: 'UMBIC-TEST-HOST' }),
    MACHINE_TAG,
  );
  assert.notEqual(deriveMachineTag({ ...VECTOR_INFO, osVersion: '6.8.0-other' }), MACHINE_TAG);
});

test('vector 1 encodes and decodes with all fields', () => {
  const withoutVersion = {
    machineTag: MACHINE_TAG,
    timestampNs: T0,
    instanceTag: 0xa1b2c3,
    sequence: 291,
  };
  assert.equal(encodeUmbic(withoutVersion), VECTOR_CODE);
  assert.equal(encodeUmbic({ ...withoutVersion, version: 1 }), VECTOR_CODE);

  const decoded = decodeUmbic(VECTOR_CODE);
  assert.equal(decoded.code, VECTOR_CODE);
  assert.equal(decoded.formatted, VECTOR_FORMATTED);
  assert.equal(decoded.version, 1);
  assert.equal(decoded.machineTag, MACHINE_TAG);
  assert.equal(decoded.timestampNs, T0);
  assert.equal(decoded.timestampIso, '2023-11-14T22:13:20.123456789Z');
  assert.equal(decoded.instanceTag, 0xa1b2c3);
  assert.equal(decoded.sequence, 291);
  assert.equal(decoded.checksum, 0xc1);

  assert.equal(verifyUmbic(VECTOR_CODE), true);
  assert.equal(verifyUmbic(VECTOR_FORMATTED), true);
  assert.equal(formatUmbic(VECTOR_CODE), VECTOR_FORMATTED);
  assert.equal(formatUmbic(VECTOR_FORMATTED.toLowerCase()), VECTOR_FORMATTED);
});

test('decoder accepts lowercase, hyphens, whitespace, and Crockford aliases', () => {
  assert.equal(decodeUmbic(VECTOR_FORMATTED.toLowerCase()).code, VECTOR_CODE);
  assert.equal(decodeUmbic(` ${VECTOR_CODE.slice(0, 8)} ${VECTOR_CODE.slice(8)} `).code, VECTOR_CODE);
  assert.equal(decodeUmbic(`${VECTOR_CODE.slice(0, -1)}i`).code, VECTOR_CODE);
  assert.equal(decodeUmbic(`${VECTOR_CODE.slice(0, -1)}l`).code, VECTOR_CODE);

  const withZeros = '3DCJWNYZ87RQJYEFWFC5SMBA3CP3003B';
  assert.equal(decodeUmbic(withZeros.replaceAll('0', 'o')).code, withZeros);
});

test('decoder rejects tampering, bad input, and unknown versions', () => {
  const tampered = `${VECTOR_CODE.slice(0, -1)}2`;
  expectUmbicError(() => decodeUmbic(tampered), 'INVALID_CHECKSUM');
  assert.equal(verifyUmbic(tampered), false);

  expectUmbicError(() => decodeUmbic(''), 'INVALID_CODE');
  expectUmbicError(() => decodeUmbic('ABC'), 'INVALID_CODE');
  expectUmbicError(() => decodeUmbic('U'.repeat(32)), 'INVALID_CODE');
  expectUmbicError(() => decodeUmbic(`${VECTOR_CODE}A`), 'INVALID_CODE');

  const bytes = decodeBase32(VECTOR_CODE);
  bytes[0] = ((bytes[0] ?? 0) & 0x0f) | 0x20; // Version nibble 2.
  bytes[19] = crc8(bytes, 0, 19);
  const future = encodeBase32(bytes);
  expectUmbicError(() => decodeUmbic(future), 'UNSUPPORTED_VERSION');
  assert.equal(verifyUmbic(future), false);
});

test('encoder and generator reject out-of-range fields', () => {
  const base = {
    version: 1,
    machineTag: MACHINE_TAG,
    timestampNs: T0,
    instanceTag: 0xa1b2c3,
    sequence: 291,
  };
  expectUmbicError(() => encodeUmbic({ ...base, version: 2 }), 'UNSUPPORTED_VERSION');
  expectUmbicError(() => encodeUmbic({ ...base, machineTag: 1n << 48n }), 'INVALID_FIELD');
  expectUmbicError(() => encodeUmbic({ ...base, machineTag: -1n }), 'INVALID_FIELD');
  expectUmbicError(() => encodeUmbic({ ...base, timestampNs: U64_MAX + 1n }), 'INVALID_FIELD');
  expectUmbicError(() => encodeUmbic({ ...base, instanceTag: 1 << 24 }), 'INVALID_FIELD');
  expectUmbicError(() => encodeUmbic({ ...base, sequence: 4096 }), 'INVALID_FIELD');
  expectUmbicError(() => encodeUmbic({ ...base, sequence: 1.5 }), 'INVALID_FIELD');

  expectUmbicError(() => createGenerator({ machineTag: 1n << 48n }), 'INVALID_FIELD');
  expectUmbicError(() => createGenerator({ instanceTag: -1 }), 'INVALID_FIELD');
  expectUmbicError(() => createGenerator({ sequenceBase: 4096 }), 'INVALID_FIELD');
});

test('generator follows the sequence across equal, advancing, and backwards clocks', () => {
  let now = T0;
  const options = {
    machineInfo: VECTOR_INFO,
    clock: () => now,
    instanceTag: 0xa1b2c3,
    sequenceBase: 0x123,
  };
  const generator = createGenerator(options);
  const codes = [generator.next(), generator.next()];
  now = T0 + 1000n;
  codes.push(generator.next());
  now = T0 - 500n;
  codes.push(generator.next());
  now = T0 + 2000n;
  codes.push(generator.next());

  assert.equal(new Set(codes).size, codes.length);
  assert.deepEqual(codes.map(fieldsOf), [
    [T0, 291],
    [T0, 292],
    [T0 + 1000n, 291],
    [T0 + 1000n, 292],
    [T0 + 2000n, 291],
  ]);
  assert.equal(codes[0], VECTOR_CODE);

  const nextFormatted = generator.nextFormatted();
  assert.deepEqual(fieldsOf(nextFormatted), [T0 + 2000n, 292]);
  assert.equal(formatUmbic(nextFormatted), nextFormatted);

  for (const code of codes) {
    const decoded = decodeUmbic(code);
    assert.equal(decoded.machineTag, MACHINE_TAG);
    assert.equal(decoded.instanceTag, 0xa1b2c3);
  }
});

test('sequence overflow borrows one nanosecond (vector 2)', () => {
  const generator = createGenerator({
    machineTag: MACHINE_TAG,
    clock: () => T0,
    instanceTag: 0xa1b2c3,
    sequenceBase: 4094,
  });
  const codes = [generator.next(), generator.next(), generator.next(), generator.next()];
  assert.deepEqual(codes, [
    '3DCJWNYZ87RQJYEFWFC5SMAT3CP3ZZGA',
    '3DCJWNYZ87RQJYEFWFC5SMAT3CP3ZZRD',
    '3DCJWNYZ87RQJYEFWFC5SMBA3CP3003B',
    '3DCJWNYZ87RQJYEFWFC5SMBA3CP300BC',
  ]);
  assert.deepEqual(codes.map(fieldsOf), [
    [T0, 4094],
    [T0, 4095],
    [T0 + 1n, 0],
    [T0 + 1n, 1],
  ]);
});

test('generator rejects clock values outside the 64-bit range', () => {
  const negative: GeneratorOptions = {
    machineTag: MACHINE_TAG,
    clock: () => -1n,
    instanceTag: 1,
    sequenceBase: 0,
  };
  expectUmbicError(() => createGenerator(negative).next(), 'CLOCK_OUT_OF_RANGE');

  const tooLarge: GeneratorOptions = {
    machineTag: MACHINE_TAG,
    clock: () => U64_MAX + 1n,
    instanceTag: 1,
    sequenceBase: 0,
  };
  expectUmbicError(() => createGenerator(tooLarge).next(), 'CLOCK_OUT_OF_RANGE');

  const atMax = createGenerator({
    machineTag: MACHINE_TAG,
    clock: () => U64_MAX,
    instanceTag: 1,
    sequenceBase: 4095,
  });
  assert.equal(decodeUmbic(atMax.next()).sequence, 4095);
  expectUmbicError(() => atMax.next(), 'CLOCK_OUT_OF_RANGE');
});

test('different instance tags separate generators with the same clock', () => {
  const first = createGenerator({
    machineTag: MACHINE_TAG,
    clock: () => T0,
    instanceTag: 1,
    sequenceBase: 0,
  });
  const second = createGenerator({
    machineTag: MACHINE_TAG,
    clock: () => T0,
    instanceTag: 2,
    sequenceBase: 0,
  });
  const firstCode = first.next();
  const secondCode = second.next();
  assert.notEqual(firstCode, secondCode);
  assert.equal(decodeUmbic(firstCode).instanceTag, 1);
  assert.equal(decodeUmbic(secondCode).instanceTag, 2);
});

test('detected machine facts are normalized and produce a stable tag', () => {
  const info = detectMachineInfo();
  for (const value of [info.osFamily, info.osVersion, info.arch, info.hostname]) {
    assert.ok(value.length > 0);
    assert.equal(value, value.toLowerCase());
  }
  assert.equal(typeof info.machineId, 'string');
  assert.equal(deriveMachineTag(info), createGenerator({ machineInfo: info }).machineTag);
});

test('default generator produces unique verifiable codes', () => {
  const generator = createGenerator();
  const codes = new Set<string>();
  for (let i = 0; i < 10_000; i++) {
    const code = generator.next();
    assert.equal(code.length, 32);
    assert.equal(verifyUmbic(code), true);
    codes.add(code);
  }
  assert.equal(codes.size, 10_000);

  const decoded = decodeUmbic(generator.next());
  assert.equal(decoded.version, 1);
  assert.equal(decoded.machineTag, generator.machineTag);
  assert.equal(decoded.instanceTag, generator.instanceTag);
  assert.equal(decoded.timestampIso.endsWith('Z'), true);
  assert.equal(verifyUmbic(generateUmbic()), true);
});

test('formatTimestampNs formats nanoseconds in UTC', () => {
  assert.equal(formatTimestampNs(0n), '1970-01-01T00:00:00.000000000Z');
  assert.equal(formatTimestampNs(1_000_000_000n), '1970-01-01T00:00:01.000000000Z');
  assert.equal(formatTimestampNs(T0), '2023-11-14T22:13:20.123456789Z');
});
