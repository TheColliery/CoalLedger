// 31a U2 (class i): a git spawn that hits its deadline did NOT answer. The gate must FAIL by name
// (verify.mjs's pointer gate, the check-ignore probe) and configure must warn, never read the
// timeout as "not tracked" or as a silent pass. Pure classifier legs run everywhere; the two
// end-to-end legs need a POSIX shell to stand in for git and are probed, skipped visibly otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitDidNotAnswer, trackedState, GIT_SPAWN_TIMEOUT_MS } from './lib/git-answer.mjs';
import { classifyCheckIgnoreResult } from './lib/pointer-check.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const CONFIGURE = path.join(HERE, 'configure.mjs');
const VERIFY = path.join(HERE, 'verify.mjs');

const TIMED_OUT = { status: null, signal: 'SIGTERM', error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }), stdout: '', stderr: '' };
const ABSENT = { status: null, signal: null, error: Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' }), stdout: '', stderr: '' };
const ANSWERED = { status: 0, signal: null, error: undefined, stdout: 'x\n', stderr: '' };
const NOT_TRACKED = { status: 1, signal: null, error: undefined, stdout: '', stderr: '' };

test('a git spawn killed at its deadline did not answer, and its tracked state is unknown, not untracked', () => {
  assert.equal(gitDidNotAnswer(TIMED_OUT), true);
  assert.equal(trackedState(TIMED_OUT), 'unknown');
});

test('a git spawn killed by a signal with no error object did not answer either', () => {
  assert.equal(gitDidNotAnswer({ status: null, signal: 'SIGKILL', error: undefined }), true);
});

test('git absent (ENOENT) is an answer of no git, not a timeout: it stays untracked and keeps its visible SKIP', () => {
  assert.equal(gitDidNotAnswer(ABSENT), false);
  assert.equal(trackedState(ABSENT), 'untracked');
});

test('git exit 0 reads tracked, exit 1 reads untracked', () => {
  assert.equal(trackedState(ANSWERED), 'tracked');
  assert.equal(trackedState(NOT_TRACKED), 'untracked');
});

test('check-ignore that timed out names the timeout, not "failed to spawn"', () => {
  const v = classifyCheckIgnoreResult(TIMED_OUT);
  assert.equal(v.ok, false);
  assert.match(v.message, /timed out or was killed/);
  assert.doesNotMatch(v.message, /failed to spawn/);
});

test('check-ignore with git absent keeps its "failed to spawn" message', () => {
  const v = classifyCheckIgnoreResult(ABSENT);
  assert.equal(v.ok, false);
  assert.match(v.message, /failed to spawn/);
});

// A POSIX stand-in for git: `probe` answers, anything else sleeps past every deadline. `exec` makes
// the sleep the direct child, so the kill reaches it and spawnSync does not wait on an orphan's pipe.
function fakeGit(t) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'git-timeout-bin-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const gitPath = path.join(bin, 'git');
  fs.writeFileSync(gitPath, '#!/bin/sh\nif [ "$1" = probe ]; then echo probe-ok; exit 0; fi\nexec sleep 600\n', { mode: 0o755 });
  return bin;
}

// Capability probe: does a file named `git` in a PATH folder of its own run here? False on Windows
// (no extensionless script runs there), and then the end-to-end legs are skipped by name.
function canRunFakeGit(t) {
  const bin = fakeGit(t);
  const r = spawnSync('git', ['probe'], { encoding: 'utf8', timeout: 10000, env: { PATH: bin } });
  return r.status === 0 && /probe-ok/.test(r.stdout);
}

test('verify.mjs with a git that never answers ends in a named timeout FAIL on the pointer gate, not a SKIP', (t) => {
  if (!canRunFakeGit(t)) { t.skip('cannot run a fake git here (capability probe): the end-to-end leg needs an extensionless POSIX script named git'); return; }
  const bin = fakeGit(t);
  const r = spawnSync(process.execPath, [VERIFY], { cwd: REPO, encoding: 'utf8', timeout: 240000, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, new RegExp(`^ {2}FAIL git ls-files did not answer within ${GIT_SPAWN_TIMEOUT_MS} ms`, 'm'), r.stdout);
  assert.doesNotMatch(r.stdout, /pointer check SKIPPED/, 'the timeout must not read as the visible SKIP line');
});

test('configure.mjs with a git that never answers warns that tracking is unknown, and still migrates', (t) => {
  if (!canRunFakeGit(t)) { t.skip('cannot run a fake git here (capability probe): the end-to-end leg needs an extensionless POSIX script named git'); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-timeout-cfg-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const proj = path.join(root, 'proj');
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  fs.mkdirSync(path.join(proj, '.claude'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const legacy = path.join(proj, '.coalledger.json');
  fs.writeFileSync(legacy, '{ "language": "en" }\n');
  const bin = fakeGit(t);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_') || k.startsWith('CLAUDE_')) delete env[k];
  const r = spawnSync(process.execPath, [CONFIGURE, '--updateMode', 'off'], { cwd: proj, env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `configure exited ${r.status}:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /Warning: git did not answer within 10 s, so it is not known whether .+ is tracked by git/, r.stderr);
  assert.equal(fs.existsSync(`${legacy}.bak`), true, 'the migration still ran: the legacy file is kept as its backup');
});
