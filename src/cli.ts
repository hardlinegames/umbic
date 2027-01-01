#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  UmbicError,
  createGenerator,
  decodeUmbic,
  deriveMachineTag,
  detectMachineInfo,
} from './index.ts';

const HELP = `UMBIC - Unique Machine-Based Identifying Code

Usage:
  umbic [--count N] [--raw]     Generate codes (default: 1)
  umbic inspect <code>          Show the fields of a code
  umbic verify <code>           Check format, version, and checksum
  umbic machine                 Show the detected machine namespace
  umbic --help | --version

Options:
  -n, --count <N>   Number of codes to generate (1-1000000, default: 1)
      --raw         Print canonical 32-character codes without hyphens
  -h, --help        Show this help
  -v, --version     Show the package version
`;

function packageVersion(): string {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function parseCount(raw: string | undefined): number {
  if (raw === undefined) return 1;
  if (!/^\d+$/.test(raw)) {
    throw new RangeError('--count must be a positive integer');
  }
  const count = Number(raw);
  if (!Number.isSafeInteger(count) || count < 1 || count > 1_000_000) {
    throw new RangeError('--count must be between 1 and 1000000');
  }
  return count;
}

function hex(value: bigint | number, width: number): string {
  return value.toString(16).padStart(width, '0');
}

function execute(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        count: { type: 'string', short: 'n' },
        raw: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (error) {
    process.stderr.write(`error: ${(error as Error).message}\n\n${HELP}`);
    return 2;
  }

  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;

  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }

  if (command === undefined) {
    let count: number;
    try {
      count = parseCount(values.count);
    } catch (error) {
      process.stderr.write(`error: ${(error as Error).message}\n`);
      return 2;
    }
    const generator = createGenerator();
    let output = '';
    for (let i = 0; i < count; i++) {
      output += (values.raw ? generator.next() : generator.nextFormatted()) + '\n';
    }
    process.stdout.write(output);
    return 0;
  }

  if (command === 'inspect' || command === 'verify') {
    if (rest.length !== 1) {
      process.stderr.write(`error: usage: umbic ${command} <code>\n`);
      return 2;
    }
    const code = rest[0] ?? '';
    if (command === 'verify') {
      try {
        decodeUmbic(code);
        process.stdout.write('valid\n');
        return 0;
      } catch (error) {
        if (error instanceof UmbicError) {
          process.stderr.write(`invalid: ${error.message}\n`);
          return 1;
        }
        throw error;
      }
    }
    try {
      const decoded = decodeUmbic(code);
      const lines = [
        `code          ${decoded.formatted}`,
        `version       ${decoded.version}`,
        `machine tag   ${hex(decoded.machineTag, 12)}`,
        `timestamp     ${decoded.timestampIso}`,
        `timestamp ns  ${decoded.timestampNs}`,
        `instance tag  ${hex(decoded.instanceTag, 6)}`,
        `sequence      ${decoded.sequence}`,
        `checksum      0x${hex(decoded.checksum, 2)}`,
      ];
      process.stdout.write(`${lines.join('\n')}\n`);
      return 0;
    } catch (error) {
      if (error instanceof UmbicError) {
        process.stderr.write(`error: ${error.message}\n`);
        return 1;
      }
      throw error;
    }
  }

  if (command === 'machine') {
    if (rest.length !== 0) {
      process.stderr.write('error: usage: umbic machine\n');
      return 2;
    }
    const info = detectMachineInfo();
    const tag = deriveMachineTag(info);
    const lines = [
      `os family     ${info.osFamily}`,
      `os version    ${info.osVersion}`,
      `arch          ${info.arch}`,
      `hostname      ${info.hostname}`,
      `machine id    ${info.machineId === '' ? 'not available' : 'available (value not shown)'}`,
      `machine tag   ${hex(tag, 12)}`,
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
  }

  process.stderr.write(`error: unknown command: ${command}\n\n${HELP}`);
  return 2;
}

process.exitCode = execute(process.argv.slice(2));
