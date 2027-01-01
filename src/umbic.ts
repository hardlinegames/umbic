import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { BASE32_ALPHABET, decodeBase32, encodeBase32 } from './base32.ts';
import { crc8 } from './crc8.ts';
import { deriveMachineTag, detectMachineInfo, type MachineInfo } from './machine.ts';

export const UMBIC_VERSION = 1;
export const UMBIC_CHARS = 32;
export const UMBIC_BYTES = 20;

const U64_MAX = (1n << 64n) - 1n;
const MACHINE_TAG_MAX = (1n << 48n) - 1n;
const INSTANCE_TAG_MAX = 0xff_ffff;
const SEQUENCE_MAX = 0x0fff;
const NS_PER_SECOND = 1_000_000_000n;

export type UmbicErrorCode =
  | 'INVALID_CODE'
  | 'INVALID_CHECKSUM'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_FIELD'
  | 'CLOCK_OUT_OF_RANGE';

export class UmbicError extends Error {
  readonly code: UmbicErrorCode;

  constructor(code: UmbicErrorCode, message: string) {
    super(message);
    this.name = 'UmbicError';
    this.code = code;
  }
}

/** Values packed into a UMBIC code. Version defaults to 1 when encoding. */
export interface UmbicPayload {
  version?: number;
  machineTag: bigint;
  timestampNs: bigint;
  instanceTag: number;
  sequence: number;
}

/** A decoded and verified UMBIC code. */
export interface DecodedUmbic {
  /** Canonical 32-character form. */
  code: string;
  /** Display form, eight groups of four characters separated by hyphens. */
  formatted: string;
  version: number;
  machineTag: bigint;
  timestampNs: bigint;
  /** UTC timestamp with nanosecond digits, e.g. 2023-11-14T22:13:20.123456789Z. */
  timestampIso: string;
  instanceTag: number;
  sequence: number;
  checksum: number;
}

/** Returns the current local wall-clock time in nanoseconds since the Unix epoch. */
export type Clock = () => bigint;

export interface GeneratorOptions {
  /** Machine facts used to derive the machine tag. Default: detectMachineInfo(). */
  machineInfo?: MachineInfo;
  /** Pre-derived 48-bit machine tag. Overrides machineInfo. */
  machineTag?: bigint;
  /** Nanosecond clock. Default: systemClockNs. */
  clock?: Clock;
  /** Fixed 24-bit instance tag. Default: 24 random bits from the OS CSPRNG. */
  instanceTag?: number;
  /** Fixed 12-bit sequence base. Default: 12 random bits from the OS CSPRNG. */
  sequenceBase?: number;
}

function assertIntegerInRange(value: number, min: number, max: number, name: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new UmbicError('INVALID_FIELD', `${name} must be an integer in ${min}..${max}`);
  }
}

function assertBigIntInRange(value: bigint, min: bigint, max: bigint, name: string): void {
  if (typeof value !== 'bigint' || value < min || value > max) {
    throw new UmbicError('INVALID_FIELD', `${name} must be an integer in ${min}..${max}`);
  }
}

function groupCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-');
}

/** Format a 64-bit nanosecond timestamp as UTC ISO 8601 with nine fractional digits. */
export function formatTimestampNs(timestampNs: bigint): string {
  if (typeof timestampNs !== 'bigint' || timestampNs < 0n || timestampNs > U64_MAX) {
    throw new UmbicError('INVALID_FIELD', 'timestampNs must be an unsigned 64-bit integer');
  }
  const seconds = timestampNs / NS_PER_SECOND;
  const nanos = timestampNs % NS_PER_SECOND;
  const head = new Date(Number(seconds) * 1000).toISOString().slice(0, 19);
  return `${head}.${nanos.toString().padStart(9, '0')}Z`;
}

/**
 * Wall-clock nanoseconds since the Unix epoch.
 * Anchored to performance.timeOrigin, advanced by the monotonic performance.now() clock.
 * Resolution is limited by the available Node.js clock (sub-millisecond, not exact ns).
 */
export function systemClockNs(): bigint {
  const origin = performance.timeOrigin;
  const originMs = Math.floor(origin);
  const elapsed = performance.now();
  const elapsedMs = Math.floor(elapsed);
  const fractionNs =
    Math.round((origin - originMs) * 1_000_000) + Math.round((elapsed - elapsedMs) * 1_000_000);
  return BigInt(originMs + elapsedMs) * 1_000_000n + BigInt(fractionNs);
}

function normalizeCode(input: string): string {
  if (typeof input !== 'string') {
    throw new UmbicError('INVALID_CODE', 'Code must be a string');
  }
  const cleaned = input.replace(/[\s-]+/g, '').toUpperCase();
  if (cleaned.length !== UMBIC_CHARS) {
    throw new UmbicError('INVALID_CODE', `Code must have ${UMBIC_CHARS} characters (got ${cleaned.length})`);
  }
  let mapped = '';
  for (const char of cleaned) {
    const canonical = char === 'I' || char === 'L' ? '1' : char === 'O' ? '0' : char;
    if (!BASE32_ALPHABET.includes(canonical)) {
      throw new UmbicError('INVALID_CODE', `Invalid character: ${JSON.stringify(char)}`);
    }
    mapped += canonical;
  }
  return mapped;
}

/**
 * Pack V(4) | M(48) | T(64) | I(24) | S(12) | C(8) into 20 bytes, seal with CRC-8,
 * and encode as 32 Crockford Base32 characters.
 */
export function encodeUmbic(payload: UmbicPayload): string {
  const version = payload.version ?? UMBIC_VERSION;
  if (!Number.isInteger(version) || version !== UMBIC_VERSION) {
    throw new UmbicError('UNSUPPORTED_VERSION', `Unsupported UMBIC version: ${String(version)}`);
  }
  assertBigIntInRange(payload.machineTag, 0n, MACHINE_TAG_MAX, 'machineTag');
  assertBigIntInRange(payload.timestampNs, 0n, U64_MAX, 'timestampNs');
  assertIntegerInRange(payload.instanceTag, 0, INSTANCE_TAG_MAX, 'instanceTag');
  assertIntegerInRange(payload.sequence, 0, SEQUENCE_MAX, 'sequence');

  const prefix =
    (BigInt(version) << 148n) |
    (payload.machineTag << 100n) |
    (payload.timestampNs << 36n) |
    (BigInt(payload.instanceTag) << 12n) |
    BigInt(payload.sequence);

  const bytes = new Uint8Array(UMBIC_BYTES);
  for (let i = 0; i < 19; i++) {
    bytes[i] = Number((prefix >> BigInt((18 - i) * 8)) & 0xffn);
  }
  bytes[19] = crc8(bytes, 0, 19);
  return encodeBase32(bytes);
}

/**
 * Decode and verify a UMBIC code. Accepts canonical, hyphenated, lowercase,
 * and Crockford aliases (I/L -> 1, O -> 0). The checksum is verified first.
 */
export function decodeUmbic(input: string): DecodedUmbic {
  const code = normalizeCode(input);
  const bytes = decodeBase32(code);
  const checksum = bytes[19] ?? 0;
  const expected = crc8(bytes, 0, 19);
  if (checksum !== expected) {
    throw new UmbicError(
      'INVALID_CHECKSUM',
      `Checksum mismatch: got 0x${checksum.toString(16).padStart(2, '0')}, expected 0x${expected
        .toString(16)
        .padStart(2, '0')}`,
    );
  }

  let prefix = 0n;
  for (let i = 0; i < 19; i++) {
    prefix = (prefix << 8n) | BigInt(bytes[i] ?? 0);
  }
  const version = Number((prefix >> 148n) & 15n);
  if (version !== UMBIC_VERSION) {
    throw new UmbicError('UNSUPPORTED_VERSION', `Unsupported UMBIC version: ${version}`);
  }
  const machineTag = (prefix >> 100n) & MACHINE_TAG_MAX;
  const timestampNs = (prefix >> 36n) & U64_MAX;
  const instanceTag = Number((prefix >> 12n) & 0xff_ffffn);
  const sequence = Number(prefix & 0xfffn);

  return {
    code,
    formatted: groupCode(code),
    version,
    machineTag,
    timestampNs,
    timestampIso: formatTimestampNs(timestampNs),
    instanceTag,
    sequence,
    checksum,
  };
}

/** True when the code is well formed, has a valid checksum, and uses version 1. */
export function verifyUmbic(input: string): boolean {
  try {
    decodeUmbic(input);
    return true;
  } catch {
    return false;
  }
}

/** Validate a code and return its hyphenated display form. */
export function formatUmbic(input: string): string {
  return decodeUmbic(input).formatted;
}

function randomBits(bytes: number): number {
  let value = 0;
  for (const byte of randomBytes(bytes)) {
    value = value * 256 + byte;
  }
  return value;
}

/**
 * Stateful UMBIC v1 generator. A generator never repeats a (timestamp, sequence)
 * pair, even when the clock stalls or moves backwards.
 */
export class UmbicGenerator {
  readonly machineTag: bigint;
  readonly instanceTag: number;
  readonly sequenceBase: number;
  readonly #clock: Clock;
  #lastTimestampNs = 0n;
  #lastSequence = 0;
  #started = false;

  constructor(options: GeneratorOptions = {}) {
    const machineTag = options.machineTag ?? deriveMachineTag(options.machineInfo ?? detectMachineInfo());
    assertBigIntInRange(machineTag, 0n, MACHINE_TAG_MAX, 'machineTag');

    const instanceTag = options.instanceTag ?? randomBits(3);
    assertIntegerInRange(instanceTag, 0, INSTANCE_TAG_MAX, 'instanceTag');

    const sequenceBase = options.sequenceBase ?? randomBits(2) & SEQUENCE_MAX;
    assertIntegerInRange(sequenceBase, 0, SEQUENCE_MAX, 'sequenceBase');

    this.machineTag = machineTag;
    this.instanceTag = instanceTag;
    this.sequenceBase = sequenceBase;
    this.#clock = options.clock ?? systemClockNs;
  }

  /** Advance the logical clock and return the fields of the next code. */
  nextFields(): UmbicPayload {
    const now = this.#clock();
    if (typeof now !== 'bigint' || now < 0n || now > U64_MAX) {
      throw new UmbicError('CLOCK_OUT_OF_RANGE', 'Clock must return an unsigned 64-bit nanosecond timestamp');
    }

    if (!this.#started || now > this.#lastTimestampNs) {
      this.#lastTimestampNs = now;
      this.#lastSequence = this.sequenceBase;
      this.#started = true;
    } else {
      this.#lastSequence += 1;
      if (this.#lastSequence > SEQUENCE_MAX) {
        if (this.#lastTimestampNs === U64_MAX) {
          throw new UmbicError('CLOCK_OUT_OF_RANGE', 'Sequence overflow at the end of the 64-bit timestamp range');
        }
        this.#lastTimestampNs += 1n;
        this.#lastSequence = 0;
      }
    }

    return {
      version: UMBIC_VERSION,
      machineTag: this.machineTag,
      timestampNs: this.#lastTimestampNs,
      instanceTag: this.instanceTag,
      sequence: this.#lastSequence,
    };
  }

  /** Generate the next canonical 32-character code. */
  next(): string {
    return encodeUmbic(this.nextFields());
  }

  /** Generate the next code in hyphenated display form. */
  nextFormatted(): string {
    return groupCode(this.next());
  }
}

export function createGenerator(options?: GeneratorOptions): UmbicGenerator {
  return new UmbicGenerator(options);
}

let sharedGenerator: UmbicGenerator | undefined;

/** Generate one code from a process-wide shared generator. */
export function generateUmbic(): string {
  sharedGenerator ??= new UmbicGenerator();
  return sharedGenerator.next();
}
