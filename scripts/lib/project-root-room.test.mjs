// The project walk that config-load.mjs runs (findProjectRoot), cell by cell. Outside home a .git
// above the start folder marks the project only when the runner owns it; inside home the config
// markers decide, and the walk stops at home. Every cell makes its own folders with mkdtemp under the
// OS temp folder and passes its own home. The owner reads are stood in for by owner-stand-in.cjs where
// a cell needs one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findProjectRoot } from './config-load.mjs';

const require = createRequire(import.meta.url);
const stand = require('./owner-stand-in.cjs');

const RUNNER = 1000;
const OTHER = 2000;

function sandbox(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-root-room-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  return { base, home };
}
const mk = (p) => { fs.mkdirSync(p, { recursive: true }); return p; };
const config = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{}\n'); };
const real = (p) => fs.realpathSync.native(p);

// Runs `fn` with the owner reads stood in: every path belongs to `uid`.
function asOwner(uid, fn) {
  const restore = stand.install(fs, { runner: RUNNER, owner: () => uid });
  try { return fn(); } finally { restore(); }
}

test('outside home, a config above the start folder with no .git: the start folder is the project', (t) => {
  const { base, home } = sandbox(t);
  config(path.join(base, 'outside', '.coalledger.json'));
  const start = mk(path.join(base, 'outside', 'proj', 'sub'));
  assert.equal(findProjectRoot(start, home), real(start));
});

test('outside home, a .git in the start folder below a config above it marks the project: the walk stops there', (t) => {
  const { base, home } = sandbox(t);
  config(path.join(base, 'outside', '.coalledger.json'));
  const start = mk(path.join(base, 'outside', 'proj', 'sub'));
  mk(path.join(start, '.git'));
  assert.equal(findProjectRoot(start, home), real(start));
});

test('outside home, a .git above the start folder that the runner does not own does not mark the project', (t) => {
  const { base, home } = sandbox(t);
  config(path.join(base, 'outside', '.coalledger.json'));
  mk(path.join(base, 'outside', 'proj', '.git'));
  const start = mk(path.join(base, 'outside', 'proj', 'sub'));
  const root = asOwner(OTHER, () => findProjectRoot(start, home));
  assert.equal(root, real(start));
});

test('outside home, a .git above the start folder that the runner owns marks the project', (t) => {
  const { base, home } = sandbox(t);
  mk(path.join(base, 'outside', 'proj', '.git'));
  const start = mk(path.join(base, 'outside', 'proj', 'sub'));
  const root = asOwner(RUNNER, () => findProjectRoot(start, home));
  assert.equal(root, real(path.join(base, 'outside', 'proj')));
});

test('outside home, a .git in the start folder marks the project whoever owns it', (t) => {
  const { base, home } = sandbox(t);
  const start = mk(path.join(base, 'outside', 'proj'));
  mk(path.join(start, '.git'));
  const root = asOwner(OTHER, () => findProjectRoot(start, home));
  assert.equal(root, real(start));
});

test('inside home, a config above home is not read: the start folder is the project', (t) => {
  const { base, home } = sandbox(t);
  config(path.join(base, '.coalledger.json'));
  const start = mk(path.join(home, 'proj'));
  assert.equal(findProjectRoot(start, home), real(start));
});

test('inside home, a config between the start folder and home is read', (t) => {
  const { home } = sandbox(t);
  config(path.join(home, 'mid', '.coalledger.json'));
  const start = mk(path.join(home, 'mid', 'x'));
  assert.equal(findProjectRoot(start, home), real(path.join(home, 'mid')));
});

test('a start folder at home is the project when nothing marks home', (t) => {
  const { home } = sandbox(t);
  assert.equal(findProjectRoot(home, home), real(home));
});

test('outside home, a config that no longer counts gets one NOT READ notice as the first line', async (t) => {
  const { configNotices } = await import('./config-load.mjs');
  const { base, home } = sandbox(t);
  config(path.join(base, 'outside', '.coalledger.json'));
  const start = mk(path.join(base, 'outside', 'proj', 'sub'));
  const lines = configNotices(start, home);
  assert.equal(lines.length >= 1, true);
  assert.match(lines[0], /^\[CoalLedger\] NOT READ: /);
  assert.ok(lines[0].includes(`${real(path.join(base, 'outside'))} is outside your home folder`), lines[0]);
  assert.ok(lines[0].includes(`the project folder is now ${real(start)}`), lines[0]);
  assert.equal(lines.filter((l) => l.includes('NOT READ')).length, 1);
});

test('inside home, no NOT READ notice is printed for a config above home', async (t) => {
  const { configNotices } = await import('./config-load.mjs');
  const { base, home } = sandbox(t);
  config(path.join(base, '.coalledger.json'));
  const start = mk(path.join(home, 'proj'));
  assert.equal(configNotices(start, home).some((l) => l.includes('NOT READ')), false);
});

// Every shipped copy of project-root.cjs is the same bytes as this source: the plugin's scripts/lib and each skill engine's lib
// that carries a config-load copy. Reads the built dist, so it needs `node scripts/build-plugin.mjs` run first.
test('every shipped copy of project-root.cjs is the same bytes as the source', () => {
  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const repo = path.resolve(here, '..', '..');
  const source = fs.readFileSync(path.join(repo, 'scripts', 'lib', 'project-root.cjs'));
  const copies = [
    path.join(repo, 'plugin', 'scripts', 'lib', 'project-root.cjs'),
    ...['doc-consistency', 'doc-quality', 'doc-leak'].map((s) => path.join(repo, 'plugin', 'skills', s, 'lib', 'project-root.cjs')),
  ];
  for (const c of copies) assert.deepEqual(fs.readFileSync(c), source, `${path.relative(repo, c)} differs from scripts/lib/project-root.cjs`);
});
