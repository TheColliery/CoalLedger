// 36a (T-134): the doc-leak engine prints the docLeak and publicMode values in effect AFTER the config clamp, so the agent's
// route reads the value the conductor's offer reads (hooks-safety.md section 9). Legs a to e spawn the engine in a
// sandbox: a fixture HOME with the global file, a fixture project with the project file, the run list written at the path
// --list-path prints (the agent's file-tool step), then the engine read through --list --json (legs a to d; leg e spawns it
// for its flags only). Legs f and g spawn nothing: they read the SKILL and command text, which is data, never the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SANDBOX_ENV } from '../test-sandbox.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, 'doc-leak-gate.mjs');
const TMP = fs.realpathSync.native(os.tmpdir());
const HEAP_ARG = '--max-old-space-size=256';

function fixture(t, prefix) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(TMP, prefix)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }));
  return d;
}

// The sandbox: HOME and USERPROFILE at the fixture home, the TEMP family from SANDBOX_ENV, and every CLAUDE_* variable removed.
function sandboxEnv(home) {
  const e = { ...SANDBOX_ENV, HOME: home, USERPROFILE: home };
  for (const k of Object.keys(e)) if (k.startsWith('CLAUDE_')) delete e[k];
  return e;
}

function spawnGate(args, env) {
  return spawnSync(process.execPath, [HEAP_ARG, CLI, ...args], { encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', env });
}

// Lays out a global file and a project file (either may be absent) under fixture folders. The project carries a .git marker, so the walk anchors there.
function layout(t, { global, project }) {
  const home = fixture(t, 'dl-home-');
  const proj = fixture(t, 'dl-proj-');
  if (global !== undefined) {
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', '.coalledger.json'), JSON.stringify(global));
  }
  if (project !== undefined) {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.claude', 'coal', 'coalledger.json'), JSON.stringify(project));
  }
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  return { home, proj };
}

// The skill's two calls: --list-path prints the list path, the test writes the run list there, and --list --json reads it.
function runGate(t, fx) {
  const env = sandboxEnv(fx.home);
  const lp = spawnGate(['--list-path'], env);
  assert.equal(lp.status, 0, `--list-path must exit 0: ${lp.stderr}`);
  fs.writeFileSync(lp.stdout.trim(), JSON.stringify({ root: fx.proj, docs: [] }));
  return spawnGate(['--list', '--json'], env);
}

function valuesOf(result) {
  assert.equal(result.status, 0, `the engine must exit 0: ${result.stderr}`);
  const obj = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(obj).sort(), ['docLeak', 'publicMode'], 'stdout carries exactly the two values and nothing else');
  return obj;
}

test('a: a global docLeak false holds against a project docLeak true, the agent route too', (t) => {
  const fx = layout(t, { global: { docLeak: false }, project: { docLeak: true } });
  assert.equal(valuesOf(runGate(t, fx)).docLeak, false);
});

test('b: a project docLeak false with no global file reads false', (t) => {
  const fx = layout(t, { project: { docLeak: false } });
  assert.equal(valuesOf(runGate(t, fx)).docLeak, false);
});

test('c: with no project file the factory default true holds, with or without a global file', (t) => {
  const withGlobal = layout(t, { global: { docLeak: true } });
  assert.equal(valuesOf(runGate(t, withGlobal)).docLeak, true);
  const bare = layout(t, {});
  assert.equal(valuesOf(runGate(t, bare)).docLeak, true);
});

test('d: publicMode is printed as the merged value the config loader gives (project wins, no clamp)', (t) => {
  const fromGlobal = layout(t, { global: { publicMode: true }, project: { docLeak: true } });
  assert.equal(valuesOf(runGate(t, fromGlobal)).publicMode, true);
  const overridden = layout(t, { global: { publicMode: true }, project: { publicMode: false } });
  assert.equal(valuesOf(runGate(t, overridden)).publicMode, false);
});

test('e: an unknown flag exits non-zero with a usage line on stderr; --help exits 0 with usage on stdout', (t) => {
  const home = fixture(t, 'dl-flag-');
  const bad = spawnGate(['--bogus'], sandboxEnv(home));
  assert.notEqual(bad.status, 0, 'an unknown flag is an error, never ignored');
  assert.match(bad.stderr, /usage/i, 'the usage line goes to stderr');
  const help = spawnGate(['--help'], sandboxEnv(home));
  assert.equal(help.status, 0, `--help must exit 0: ${help.stderr}`);
  assert.match(help.stdout, /usage/i, 'the usage line goes to stdout');
});

// 36a INSPECT F1: the Gate line of both doc-leak SKILL copies calls the clamped engine and carries no plain-merge wording. The
// reading is a file read, no spawn, so the red run swaps only the two SKILL copies in a temp tree.
test('f: the doc-leak Gate line in both SKILL copies calls the clamped engine, with no plain-merge wording', () => {
  for (const rel of ['skills/doc-leak/SKILL.md', 'plugin/skills/doc-leak/SKILL.md']) {
    const lines = fs.readFileSync(path.join(here, '..', '..', rel), 'utf8').split(/\r?\n/);
    const gate = lines.find((l) => /Runs only when `docLeak`/.test(l)) ?? '';
    assert.match(gate, /node \.\/lib\/doc-leak-gate\.mjs --json --list/, `${rel}: the Gate line calls the clamped engine`);
    assert.doesNotMatch(gate, /global \+ project merge/, `${rel}: the Gate line carries no plain-merge wording`);
  }
});

// 36p CHANGE 4 (T-137, N1): the stats suite-state line reads the clamped gate and runs no engine step. Stats is read-only:
// --list-path removes the shared run list (repo-fs.mjs clearStaleList), so the line must not name it.
test('g: the stats suite-state line reads the clamped gate in both copies and runs no --list-path step', () => {
  for (const rel of ['commands/stats.md', 'plugin/commands/stats.md']) {
    const lines = fs.readFileSync(path.join(here, '..', '..', rel), 'utf8').split(/\r?\n/);
    const suite = lines.find((l) => /Suite state/.test(l)) ?? '';
    assert.match(suite, /never a plain merge/, `${rel}: the suite-state line says the docLeak gate is never a plain merge`);
    assert.doesNotMatch(suite, /--list-path/, `${rel}: the suite-state line runs no --list-path step (stats is read-only)`);
  }
});
