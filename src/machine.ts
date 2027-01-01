import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';

/** Normalized machine facts that feed the machine tag. */
export interface MachineInfo {
  osFamily: string;
  osVersion: string;
  arch: string;
  machineId: string;
  hostname: string;
}

export const MACHINE_DOMAIN = 'umbic.machine.v1';

function normalizeField(value: string): string {
  return value.normalize('NFC').replace(/\0/g, '').trim().toLowerCase();
}

function platformFamily(): string {
  switch (process.platform) {
    case 'darwin':
      return 'macos';
    case 'win32':
      return 'windows';
    default:
      return process.platform;
  }
}

function readMachineId(): string {
  try {
    if (process.platform === 'linux') {
      for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        try {
          const id = readFileSync(path, 'utf8').trim();
          if (id !== '') return id;
        } catch {
          // Try the next path.
        }
      }
      return '';
    }
    if (process.platform === 'darwin') {
      const output = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 2_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(output)?.[1] ?? '';
    }
    if (process.platform === 'win32') {
      const output = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        {
          encoding: 'utf8',
          timeout: 2_000,
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      );
      return /MachineGuid\s+REG_\w+\s+([0-9a-fA-F-]+)/.exec(output)?.[1] ?? '';
    }
  } catch {
    // The machine ID is optional. OS facts, architecture, and hostname still apply.
  }
  return '';
}

/** Read machine facts from the current process. Values are normalized. */
export function detectMachineInfo(): MachineInfo {
  return {
    osFamily: normalizeField(platformFamily()),
    osVersion: normalizeField(os.release()),
    arch: normalizeField(os.arch()),
    machineId: normalizeField(readMachineId()),
    hostname: normalizeField(os.hostname()),
  };
}

/**
 * Derive the 48-bit machine tag:
 * SHA-256("umbic.machine.v1" NUL osFamily NUL osVersion NUL arch NUL machineId NUL hostname),
 * first 6 bytes, big-endian.
 */
export function deriveMachineTag(info: MachineInfo): bigint {
  const fields = [MACHINE_DOMAIN, info.osFamily, info.osVersion, info.arch, info.machineId, info.hostname];
  const hash = createHash('sha256');
  fields.forEach((field, index) => {
    if (index > 0) hash.update(Uint8Array.of(0));
    hash.update(normalizeField(field), 'utf8');
  });
  const digest = hash.digest();
  let tag = 0n;
  for (let i = 0; i < 6; i++) {
    tag = (tag << 8n) | BigInt(digest[i] ?? 0);
  }
  return tag;
}
