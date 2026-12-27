import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('package metadata meets the v0.1 contract', () => {
  assert.equal(pkg.name, 'agent-detector');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.engines?.node, '>=18');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.types, './dist/index.d.ts');
  assert.equal(pkg.bin?.['agent-detector'], 'dist/cli.js');

  for (const key of ['agent', 'ai', 'cli', 'detect', 'claude-code', 'codex', 'opencode']) {
    assert.ok(pkg.keywords.includes(key), `missing keyword: ${key}`);
  }

  const entry = pkg.exports['.'];
  assert.equal(entry.types, './dist/index.d.ts');
  assert.equal(entry.import, './dist/index.js');
  assert.equal(entry.default, './dist/index.js');
  for (const file of [entry.types, entry.import, pkg.bin['agent-detector']]) {
    assert.ok(statSync(path.join(ROOT, file)).size > 0, `${file} should exist`);
  }

  const cli = readFileSync(path.join(ROOT, pkg.bin['agent-detector']), 'utf8');
  assert.ok(cli.startsWith('#!/usr/bin/env node\n'));
});

test('runtime JavaScript stays under 6 KB unpacked', () => {
  const sizes = ['dist/index.js', 'dist/cli.js'].map(
    (file) => statSync(path.join(ROOT, file)).size,
  );
  const total = sizes.reduce((sum, size) => sum + size, 0);
  assert.ok(total < 6 * 1024, `runtime JS is ${total} bytes`);
});

test('package self-reference resolves the public API', async () => {
  const mod = await import('agent-detector');
  assert.equal(typeof mod.detect, 'function');
  assert.equal(typeof mod.isAgent, 'function');
  assert.equal(typeof mod.formatForAgent, 'function');
});
