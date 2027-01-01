import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyUmbic } from '../src/index.ts';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const VECTOR = '3DCJWNYZ87RQJYEFWFC5SMAT3CP328Y1';

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('cli inspect prints the decoded fields', () => {
  const result = run(['inspect', VECTOR]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /version\s+1/);
  assert.match(result.stdout, /machine tag\s+b592e57df41f/);
  assert.match(result.stdout, /timestamp\s+2023-11-14T22:13:20\.123456789Z/);
  assert.match(result.stdout, /instance tag\s+a1b2c3/);
  assert.match(result.stdout, /sequence\s+291/);
  assert.match(result.stdout, /checksum\s+0xc1/);
});

test('cli verify accepts a valid code and rejects a changed code', () => {
  const valid = run(['verify', VECTOR]);
  assert.equal(valid.status, 0);
  assert.equal(valid.stdout.trim(), 'valid');

  const invalid = run(['verify', `${VECTOR.slice(0, -1)}2`]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /^invalid:/);
});

test('cli generates raw and formatted codes', () => {
  const raw = run(['--raw', '--count', '3']);
  assert.equal(raw.status, 0);
  const rawLines = raw.stdout.trim().split('\n');
  assert.equal(rawLines.length, 3);
  for (const line of rawLines) {
    assert.match(line, /^[0-9A-HJKMNP-TV-Z]{32}$/);
    assert.equal(verifyUmbic(line), true);
  }

  const formatted = run(['--count', '2']);
  assert.equal(formatted.status, 0);
  const formattedLines = formatted.stdout.trim().split('\n');
  assert.equal(formattedLines.length, 2);
  for (const line of formattedLines) {
    assert.match(line, /^[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){7}$/);
    assert.equal(verifyUmbic(line), true);
  }
});

test('cli machine shows the namespace without the raw machine id', () => {
  const result = run(['machine']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /machine tag\s+[0-9a-f]{12}/);
  assert.match(result.stdout, /machine id\s+(?:available \(value not shown\)|not available)/);
});

test('cli rejects unknown commands and invalid counts', () => {
  assert.equal(run(['nope']).status, 2);
  assert.equal(run(['--count', '0']).status, 2);
  assert.equal(run(['--count', 'abc']).status, 2);
  assert.equal(run(['inspect']).status, 2);
  assert.equal(run(['--help']).status, 0);
  assert.match(run(['--version']).stdout.trim(), /^\d+\.\d+\.\d+$/);
});
