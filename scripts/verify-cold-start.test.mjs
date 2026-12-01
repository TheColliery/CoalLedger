// 31a U1 (class ii): verify.mjs run ALONE in an empty tree must end in enumerated FAIL lines
// and a summary, never die while the module graph links (node/runtime.md §1). The copy has
// no ./lib folder, so every lib the gate uses is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'verify.mjs');

test('verify.mjs alone in an empty tree ends in FAIL lines and a summary, with no module-load crash', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-cold-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.copyFileSync(SOURCE, path.join(root, 'scripts', 'verify.mjs'));
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'verify.mjs')], { cwd: root, encoding: 'utf8', timeout: 120000 });
  const out = `${r.stdout}\n${r.stderr}`;
  assert.notEqual(r.status, 0, out);
  assert.match(r.stdout, /^ {2}FAIL /m, `at least one enumerated FAIL line; got:\n${out}`);
  assert.match(r.stdout, /^VERIFY: FAIL \(\d+\)$/m, `the summary line prints; got:\n${out}`);
  assert.doesNotMatch(out, /ERR_MODULE_NOT_FOUND/, 'no module-load crash');
  assert.doesNotMatch(out, /^\s+at /m, 'no stack frame');
});
