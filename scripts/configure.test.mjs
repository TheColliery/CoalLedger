// Hermetic spawn tests for scripts/configure.mjs (CWK-023): the real CLI is
// spawned as a child process against a sandboxed HOME/cwd, never imported —
// same shape as scripts/lib/hooks.test.mjs's runHook pattern, adapted for a
// CLI exit-code contract (scripts-quality.md §1: fail LOUD) instead of a
// hook's fail-silent one.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const CLI = path.join(REPO, 'scripts', 'configure.mjs');

// home = a throwaway ~ (no global .coalledger.json -> global write lands clean)
// proj = the project dir the CLI runs from (cwd)
// UMB-133: `proj` lives INSIDE the sandbox `home`, never beside it. This CLI
// WRITES, and its root walk stops only AT `home`: a sibling `proj` climbed on
// out of the sandbox, through %TEMP%, to the developer's REAL home, where their
// real `~/.claude/.coalledger.json` — spelled exactly like the nested legacy,
// and not the sandbox home's global, so not excluded — became the walk's root
// marker and the WRITE TARGET. `--language th` landed in the real global config.
// Nesting proj under the sandbox home makes the walk terminate there.
function sandbox() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-cfg-home-')));
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj);
  return { home, proj };
}
function clean(...dirs) { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }

function run(args, { home, proj }) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: proj,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, CLAUDE_CONFIG_DIR: '' },
    timeout: 20000,
  });
}

test('configure: a valid write lands at the own-dir project path (.claude/coal/coalledger.json)', () => {
  const { home, proj } = sandbox();
  try {
    const r = run(['--language', 'th'], { home, proj });
    assert.strictEqual(r.status, 0, `expected exit 0, stderr: ${r.stderr}`);
    const target = path.join(proj, '.claude', 'coal', 'coalledger.json');
    assert.ok(fs.existsSync(target), 'config must be written at the own-dir default');
    const cfg = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.strictEqual(cfg.language, 'th');
  } finally { clean(home, proj); }
});

test('configure: --global writes ~/.claude/.coalledger.json, not the project config', () => {
  const { home, proj } = sandbox();
  try {
    const r = run(['--global', '--updateMode', 'auto'], { home, proj });
    assert.strictEqual(r.status, 0, `expected exit 0, stderr: ${r.stderr}`);
    const globalTarget = path.join(home, '.claude', '.coalledger.json');
    assert.ok(fs.existsSync(globalTarget), 'global config must land at ~/.claude/.coalledger.json');
    const cfg = JSON.parse(fs.readFileSync(globalTarget, 'utf8'));
    assert.strictEqual(cfg.updateMode, 'auto');
    assert.strictEqual(fs.existsSync(path.join(proj, '.claude', 'coal', 'coalledger.json')), false, 'a --global write must NOT also touch the project config');
  } finally { clean(home, proj); }
});

test('configure: an invalid enum value exits non-zero and writes NOTHING', () => {
  const { home, proj } = sandbox();
  try {
    const r = run(['--coalledgerMode', 'banana'], { home, proj });
    assert.notStrictEqual(r.status, 0, 'invalid enum must fail loud (scripts-quality.md §1)');
    assert.ok(r.stderr.includes('coalledgerMode'), 'the error must name the offending key');
    assert.strictEqual(fs.existsSync(path.join(proj, '.claude', 'coal', 'coalledger.json')), false, 'a rejected value must write nothing');
  } finally { clean(home, proj); }
});

test('configure: an unrecognised flag exits non-zero and writes NOTHING', () => {
  const { home, proj } = sandbox();
  try {
    const r = run(['--not-a-real-flag', 'x'], { home, proj });
    assert.notStrictEqual(r.status, 0, 'an unknown flag must fail loud');
    assert.ok(r.stderr.includes('Unrecognized option'));
    assert.strictEqual(fs.existsSync(path.join(proj, '.claude', 'coal', 'coalledger.json')), false, 'a rejected flag must write nothing');
  } finally { clean(home, proj); }
});

test('configure: a LEGACY-root config migrates on write, and the old file is removed', () => {
  const { home, proj } = sandbox();
  try {
    fs.writeFileSync(path.join(proj, '.coalledger.json'), JSON.stringify({ updateCheckDays: 30 }));
    const r = run(['--language', 'en'], { home, proj });
    assert.strictEqual(r.status, 0, `expected exit 0, stderr: ${r.stderr}`);
    const migrated = path.join(proj, '.claude', 'coal', 'coalledger.json');
    assert.ok(fs.existsSync(migrated), 'the config must land at the new own-dir location');
    const cfg = JSON.parse(fs.readFileSync(migrated, 'utf8'));
    assert.strictEqual(cfg.updateCheckDays, 30, 'the pre-existing value survives the migration');
    assert.strictEqual(cfg.language, 'en', 'the new CLI-set value is also present');
    assert.strictEqual(fs.existsSync(path.join(proj, '.coalledger.json')), false, 'the legacy root file must be removed after a successful migration');
    assert.ok(r.stdout.includes('Migrated the project config'), 'the migration must be announced, not silent');
  } finally { clean(home, proj); }
});

// UMB-133 addendum (2): the NESTED legacy `.claude/.coalledger.json` migrates on
// write exactly as the root legacy does — one deprecation, one migration path.
// One assertion per test, on purpose.
function nestedLegacySandbox(t) {
  const { home, proj } = sandbox();
  t.after(() => clean(home, proj));
  const nested = path.join(proj, '.claude', '.coalledger.json');
  fs.mkdirSync(path.dirname(nested), { recursive: true });
  fs.writeFileSync(nested, JSON.stringify({ updateCheckDays: 30 }));
  return { home, proj, nested, r: run(['--language', 'en'], { home, proj }) };
}
test('configure: a NESTED-legacy config migrates on write — its values land at the canonical path', (t) => {
  const { proj, r } = nestedLegacySandbox(t);
  assert.strictEqual(r.status, 0, `expected exit 0, stderr: ${r.stderr}`);
  const migrated = path.join(proj, '.claude', 'coal', 'coalledger.json');
  assert.strictEqual(JSON.parse(fs.readFileSync(migrated, 'utf8')).updateCheckDays, 30);
});
test('configure: a NESTED-legacy config migrates on write — the old file is removed', (t) => {
  const { nested } = nestedLegacySandbox(t);
  assert.strictEqual(fs.existsSync(nested), false);
});
test('configure: a NESTED-legacy migration is announced, not silent', (t) => {
  const { r } = nestedLegacySandbox(t);
  assert.ok(r.stdout.includes('Migrated the project config'), r.stdout);
});

// --------------------------------------------------------------------------
// CWK-023 finding 1's own regression guard: an `.agents`-only project must
// never get a foreign `.claude/` planted by a fresh write. RED-FIRST,
// verified this session via `git stash push -- scripts/lib/config-load.mjs
// scripts/lib/config-load.test.mjs` (reverting ONLY the tracked loader files
// to their pre-CWK-023 committed state, leaving this untracked test file in
// place) then `node --test scripts/configure.test.mjs`: ALL SIX tests in
// this file failed — `ownDirDefault` does not exist on the pre-fix module
// (`SyntaxError: The requested module './lib/config-load.mjs' does not
// provide an export named 'ownDirDefault'`), so configure.mjs cannot even
// load, let alone plant the right directory. `git stash pop` restored the
// fix immediately after. That is a stronger RED than "resolves to the wrong
// path" — it proves this CLI is structurally built ON the fix, not merely
// coexisting with it. Not re-run live on every suite pass (stashing tracked
// source mid-run is its own hazard); this comment is the record.
// --------------------------------------------------------------------------
test('configure: an .agents-only project (no .claude/ dir anywhere) does NOT get a foreign .claude/ planted', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.agents'), { recursive: true }); // the project already uses .agents, never .claude
    const r = run(['--language', 'th'], { home, proj });
    assert.strictEqual(r.status, 0, `expected exit 0, stderr: ${r.stderr}`);
    const agentsTarget = path.join(proj, '.agents', 'coal', 'coalledger.json');
    assert.ok(fs.existsSync(agentsTarget), 'the write must land under the agent dir the project already has');
    assert.strictEqual(fs.existsSync(path.join(proj, '.claude')), false, 'no foreign .claude/ may be planted into an .agents-only project');
  } finally { clean(home, proj); }
});

// ---------------------------------------------------------------------------
// CWK-120 rows 4 + 8 (CodeRabbit claims, verified at source before adopting).
// ONE ASSERTION PER BEHAVIOUR (this room has paid five times for a
// multi-assertion sabotage test that could not discriminate).
//
// Row 4 / ride-along (a), the flock class from main's `.github` adjudication
// #14: `parseJsonc(raw) || {}` accepts a parsed body that is NOT a plain
// object -- `[]`, `"str"`, `42` -- as the config. The read side already
// refuses it (`config-load.mjs` readJsonc: `parsed && typeof parsed ===
// 'object' && !Array.isArray(parsed) ? parsed : {}`); this CLI did not.
// ---------------------------------------------------------------------------
test('configure: an ARRAY top-level config is refused, and the file written back is a plain object', () => {
  const { home, proj } = sandbox();
  try {
    const target = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '[]\n', 'utf8'); // valid JSON, not a plain object
    run(['--language', 'th'], { home, proj });
    const written = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.strictEqual(Array.isArray(written) || written === null || typeof written !== 'object', false,
      'a non-object config must never be carried forward as the config -- the write-back must be a plain object');
  } finally { clean(home, proj); }
});

test('configure: an ARRAY top-level config takes the MALFORMED path -- exit 1 (scripts-quality §1, fail loud)', () => {
  const { home, proj } = sandbox();
  try {
    const target = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '[]\n', 'utf8');
    const r = run(['--language', 'th'], { home, proj });
    assert.strictEqual(r.status, 1, `a malformed (non-object) config must exit non-zero, got ${r.status}: ${r.stdout}${r.stderr}`);
  } finally { clean(home, proj); }
});

test('configure: a STRING top-level config is refused the same way (the class is not array-only)', () => {
  const { home, proj } = sandbox();
  try {
    const target = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '"just a string"\n', 'utf8');
    run(['--language', 'th'], { home, proj });
    const written = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.strictEqual(written.language, 'th',
      'the rebuilt config must be a plain object carrying the requested key');
  } finally { clean(home, proj); }
});

// The usage line and the examples are printed so a user can copy them: each names this CLI by its full path.
test('configure: the usage line and the examples can be copied as printed', () => {
  const cliFwd = CLI.split(path.sep).join('/');
  const runs = [['--help'], [], ['--updateMod', 'off']];
  for (const args of runs) {
    const sb = sandbox();
    try {
      const r = run(args, sb);
      const text = `${r.stdout}\n${r.stderr}`;
      const all = text.split(/\r?\n/);
      assert.equal(all.some((l) => l.includes('node scripts/')), false, `a line names the CLI by a relative path (${JSON.stringify(args)}):\n${text}`);
      const usage = all.filter((l) => l.startsWith('Usage:'));
      assert.equal(usage.length, 1, `one Usage line (${JSON.stringify(args)}):\n${text}`);
      const examples = all.filter((l) => /^  node /.test(l));
      assert.equal(examples.length, 3, `three example lines (${JSON.stringify(args)}):\n${text}`);
      const quoted = `node "${cliFwd}"`;
      for (const l of [usage[0], ...examples]) assert.ok(l.includes(quoted), `not the full path: ${l}`);
      const first = examples[0].match(/^  node "([^"]+)"/);
      assert.ok(first, `the first example has no quoted path: ${examples[0]}`);
      assert.equal(fs.realpathSync.native(first[1]), fs.realpathSync.native(CLI), `the first example names another file: ${first[1]}`);
    } finally { clean(sb.home, sb.proj); }
  }
});

// Row 8: the --global help line printed a FIXED `~/.claude/.coalledger.json`
// while `globalConfigPath()` honours CLAUDE_CONFIG_DIR -- so a user with that
// variable set was told the wrong destination by the tool that writes it.
test('configure --help: the --global line names the path this run would ACTUALLY write (CLAUDE_CONFIG_DIR honoured)', () => {
  const { home, proj } = sandbox();
  const cfgDir = path.join(home, 'custom-agent-dir');
  try {
    fs.mkdirSync(cfgDir, { recursive: true });
    const r = spawnSync(process.execPath, [CLI, '--help'], {
      cwd: proj, encoding: 'utf8', timeout: 20000,
      env: { ...process.env, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, CLAUDE_CONFIG_DIR: cfgDir },
    });
    assert.ok(r.stdout.includes(path.join(cfgDir, '.coalledger.json')),
      `the --global help line must name the resolved global path; got:\n${r.stdout}`);
  } finally { clean(home, proj); }
});

// CWK-137 -- bounded reads + a contained write. End-to-end through the real CLI
// (hermetic spawn, never imported), matching this file's own house shape.
function canSymlinkCli() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-cfg-symlink-probe-')));
  try {
    const target = path.join(dir, 't.txt');
    fs.writeFileSync(target, 'x');
    fs.symlinkSync(target, path.join(dir, 'l.txt'), 'file');
    return true;
  } catch { return false; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const CLI_SYMLINK_OK = canSymlinkCli();

// 29mo (T-69): this test used to pin the defect it now refuses. An over-size config the run does not read was "treated as absent" and
// REPLACED from defaults with exit 0. The run never read those bytes, so it must not rewrite them: it is refused by name, exit 1, and the
// file is left as it was.
test('configure: an OVER-SIZE project config is refused by name (exit 1) and is never replaced, because the run did not read it', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    const original = '/*' + 'x'.repeat(1024 * 1024) + '*/'; // over MAX_CONFIG_BYTES
    fs.writeFileSync(cfgPath, original);
    const r = run(['--updateCheckDays', '9'], { home, proj });
    assert.strictEqual(r.status, 1, `an over-size existing config is refused (exit 1); got ${r.status}:\n${r.stdout}${r.stderr}`);
    assert.match(`${r.stdout}${r.stderr}`, /could not be read \(ECONFIGTOOLARGE\); nothing was written/);
    assert.strictEqual(fs.readFileSync(cfgPath, 'utf8'), original, 'the over-size config the run did not read was replaced');
  } finally { clean(home, proj); }
});

test('configure: writing to the PROJECT config target that is an EXISTING SYMLINK is REFUSED (the link target is never written through, capability-gated)', (t) => {
  if (!CLI_SYMLINK_OK) { t.skip('this seat cannot create a file symlink without elevation on this box'); return; }
  const { home, proj } = sandbox();
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-cfg-cli-victim-')));
  try {
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'ORIGINAL-OUTSIDE-FILE');
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.symlinkSync(victim, cfgPath, 'file');
    const r = run(['--updateCheckDays', '9'], { home, proj });
    assert.notStrictEqual(r.status, 0, 'a write refused by the write guard must exit non-zero (fail loud)');
    // 29mv (CI fix): the READ refuses a link that leaves the project before the write guard is reached (T-69), so the refusal is the
    // reader's line, not the write guard's word "refused". Match that line exactly: the first FAIL line, its file, its reason.
    // The path is compared by its file name because the CLI prints the project path it resolved, which may spell the temp folder differently.
    const failLine = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).find((l) => l.startsWith('FAIL ') && l.includes('coalledger.json'));
    assert.ok(failLine, `the refusal must be reported on a FAIL line naming the config, not silently swallowed; got:\n${r.stdout}${r.stderr}`);
    assert.ok(failLine.endsWith('could not be read (ENOTFILE); nothing was written'), `the refusal line is not the reader's line: ${failLine}`);
    assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'ORIGINAL-OUTSIDE-FILE', 'the symlink target outside the project must be UNTOUCHED -- this is the actual security property');
  } finally { clean(home, proj); fs.rmSync(outside, { recursive: true, force: true }); }
});

// R12 bounce 2 — changed in its own named step (testing.md's own rule: "a test proven
// wrong is changed in its own named step, and the commit states why it was wrong"). Two
// things were wrong, both self-caught at the first push: (1) this test writes a plain
// malformed TEXT file and never creates a symlink, so `CLI_SYMLINK_OK` was the WRONG
// gate -- copy-paste residue from the symlink-refusal test right above it. Gating a test
// on a capability it does not use means it never runs where that capability happens to
// be absent (this box), so no local gate could ever see what CI's ubuntu/macos/windows
// legs all caught: the assertion below. (2) `assert.strictEqual(r.status, 0, ...)`
// contradicted this room's own fail-loud discipline (scripts-quality.md §1) and the
// sibling test right above ("an ARRAY top-level config takes the MALFORMED path -- exit
// 1"): `configure.mjs`'s malformed-config catch block ALWAYS sets `process.exitCode = 1`
// -- a malformed config silently overwritten is a partial failure the user must notice,
// run continues from defaults, old config backed up where possible, but the exit code
// still reports non-zero. The code was correct; this test's exit-0 expectation was not,
// and the gate hid that for as long as this box could not create symlinks.
// Fixes: f411f330a1d57ff16dff6a9c32ee1e6e532d3cfb
test('configure: a MALFORMED config\'s .bak is written from the bytes ALREADY READ, never a re-open of the original path (CoalMine PoC-3 class, exits non-zero per scripts-quality §1 fail-loud)', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.writeFileSync(cfgPath, 'not valid json at all {{{');
    const r = run(['--updateCheckDays', '9'], { home, proj });
    assert.strictEqual(r.status, 1, `a malformed config must exit non-zero (fail loud, scripts-quality §1), got ${r.status}:\n${r.stdout}${r.stderr}`);
    assert.ok(fs.existsSync(cfgPath + '.bak'), 'the malformed config must be backed up');
    assert.strictEqual(fs.readFileSync(cfgPath + '.bak', 'utf8'), 'not valid json at all {{{', 'the backup must hold EXACTLY the bytes this run read, proving it came from rawConfig, not a fresh re-open of the config path');
    const written = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.strictEqual(written.updateCheckDays, 9, 'the rebuild from defaults must still succeed and apply the flag, despite the non-zero exit');
  } finally { clean(home, proj); }
});

// ---- 16f unit A (CWK2-042, the mkdir-before-guard class): the config's parent folder is made ONLY after the chain from the project root is judged ----
// `configure.mjs` ran `fs.mkdirSync(dirname(writePath), { recursive: true })` BEFORE writeRepoFile's containment check, so a `.claude` junction pointing OUTSIDE the
// project got an empty `coal` folder created outside and only then was the write refused (Copilot thread 4227330887, the reviewer's witness 887). The guard now
// judges the target before anything is made (mkdirRepoParents in repo-fs.mjs): a refused target makes nothing, here or outside.
function canJunction() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-cfg-junction-probe-')));
  try {
    fs.mkdirSync(path.join(d, 'a'));
    fs.symlinkSync(path.join(d, 'a'), path.join(d, 'b'), 'junction');
    return true;
  } catch { return false; }
  finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const JUNCTION_CLI_OK = canJunction();
function outsideDir() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-cfg-outside-')));
}
test('configure 16f A: a .claude junction to OUTSIDE the project is refused and NOTHING is made outside (witness 887; red on the mkdir-first code)', (t) => {
  if (!JUNCTION_CLI_OK) { t.skip('this seat cannot create a junction on this box'); return; }
  const { home, proj } = sandbox();
  const outside = outsideDir();
  t.after(() => clean(home, outside));
  fs.symlinkSync(outside, path.join(proj, '.claude'), 'junction');
  const r = run(['--severityFloor', 'high'], { home, proj });
  assert.strictEqual(r.status, 1, `the write must be refused with exit 1; got ${r.status}\n${r.stdout}${r.stderr}`);
  // 29nd (T-76): the walk of the folder chain refuses the junction at the READ, before the write guard is reached: the reader's line.
  const failLine = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).find((l) => l.startsWith('FAIL ') && l.includes('coalledger.json'));
  assert.ok(failLine && failLine.endsWith('could not be read (ENOTFILE); nothing was written'), `the refusal at the link is the reader's line: ${failLine}`);
  assert.deepStrictEqual(fs.readdirSync(outside), [], 'a refused target makes nothing outside the project');
});
test('configure 16f A: a .claude/coal junction (the second component) to OUTSIDE is refused and NOTHING is made outside', (t) => {
  if (!JUNCTION_CLI_OK) { t.skip('this seat cannot create a junction on this box'); return; }
  const { home, proj } = sandbox();
  const outside = outsideDir();
  t.after(() => clean(home, outside));
  fs.mkdirSync(path.join(proj, '.claude'));
  fs.symlinkSync(outside, path.join(proj, '.claude', 'coal'), 'junction');
  const r = run(['--severityFloor', 'high'], { home, proj });
  assert.strictEqual(r.status, 1, `exit ${r.status}\n${r.stdout}${r.stderr}`);
  // 29nd (T-76): the walk refuses the second component at the READ: the reader's line, as in the first leg.
  const failLine = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).find((l) => l.startsWith('FAIL ') && l.includes('coalledger.json'));
  assert.ok(failLine && failLine.endsWith('could not be read (ENOTFILE); nothing was written'), `the refusal at the second link is the reader's line: ${failLine}`);
  assert.deepStrictEqual(fs.readdirSync(outside), [], 'nothing is written through the second component either');
});
test('configure 16f A: a .claude junction whose target stays INSIDE the project is refused too (the folder pin is literal, as for reads)', (t) => {
  if (!JUNCTION_CLI_OK) { t.skip('this seat cannot create a junction on this box'); return; }
  const { home, proj } = sandbox();
  t.after(() => clean(home));
  fs.mkdirSync(path.join(proj, 'shared'));
  fs.symlinkSync(path.join(proj, 'shared'), path.join(proj, '.claude'), 'junction');
  const r = run(['--severityFloor', 'high'], { home, proj });
  assert.strictEqual(r.status, 1, `exit ${r.status}\n${r.stdout}${r.stderr}`);
  assert.deepStrictEqual(fs.readdirSync(path.join(proj, 'shared')), [], 'nothing is made behind the link');
});
test('configure 16f A: a real .claude folder takes the config (the plain case, green before and after)', (t) => {
  const { home, proj } = sandbox();
  t.after(() => clean(home));
  fs.mkdirSync(path.join(proj, '.claude'));
  const r = run(['--severityFloor', 'high'], { home, proj });
  assert.strictEqual(r.status, 0, `stderr: ${r.stderr}`);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(proj, '.claude', 'coal', 'coalledger.json'), 'utf8')).severityFloor, 'high');
});
test('configure 16f A: a missing .claude and .claude/coal are created INSIDE the project, one at a time, and the config is written', (t) => {
  const { home, proj } = sandbox();
  t.after(() => clean(home));
  assert.ok(!fs.existsSync(path.join(proj, '.claude')));
  const r = run(['--severityFloor', 'high'], { home, proj });
  assert.strictEqual(r.status, 0, `stderr: ${r.stderr}`);
  assert.ok(fs.statSync(path.join(proj, '.claude', 'coal')).isDirectory());
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(proj, '.claude', 'coal', 'coalledger.json'), 'utf8')).severityFloor, 'high');
});

// ---- T-74 (29qx; witness scratchpad/29mo/r/witness.mjs ITEM2): a malformed config whose BACKUP target is a folder or a link is refused BEFORE any write ----
// Before the fix readOnlyRefusal passed both (it knows only the write bit), the .bak write was refused, and the run wrote the new config over the
// malformed one with a warning ("Overwriting without a backup"). The config bytes checked below are the data-loss proof.
test('configure T-74: a malformed config with a FOLDER at its .bak is refused before any write; the config bytes are unchanged', (t) => {
  const { home, proj } = sandbox();
  t.after(() => clean(home, proj));
  fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
  const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
  const BROKEN = 'not valid json at all {{{';
  fs.writeFileSync(cfgPath, BROKEN);
  fs.mkdirSync(cfgPath + '.bak');
  const r = run(['--updateCheckDays', '9'], { home, proj });
  assert.strictEqual(r.status, 1, `the run must exit 1, got ${r.status}\n${r.stdout}${r.stderr}`);
  assert.strictEqual(fs.readFileSync(cfgPath, 'utf8'), BROKEN, 'the malformed config was overwritten although its backup target is a folder');
  const failLine = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).find((l) => l.startsWith('FAIL ') && l.includes(path.basename(cfgPath) + '.bak'));
  assert.ok(failLine, `no FAIL line names the backup target:\n${r.stdout}${r.stderr}`);
  assert.ok(failLine.includes('not a plain file'), `the refusal does not name the backup target as a non-file (a folder or a link): ${failLine}`);
  assert.ok(failLine.includes('nothing was written'), `the refusal line does not say nothing was written: ${failLine}`);
  assert.ok(fs.statSync(cfgPath + '.bak').isDirectory(), 'the folder at the backup target was touched');
});

test('configure T-74: a malformed config with a LINK at its .bak is refused before any write; nothing lands outside the project', (t) => {
  if (!JUNCTION_CLI_OK) { t.skip('this seat cannot create a junction on this box'); return; }
  const { home, proj } = sandbox();
  const outside = outsideDir();
  t.after(() => clean(home, proj, outside));
  fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
  const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
  const BROKEN = 'not valid json at all {{{';
  fs.writeFileSync(cfgPath, BROKEN);
  fs.symlinkSync(outside, cfgPath + '.bak', 'junction');
  const r = run(['--updateCheckDays', '9'], { home, proj });
  assert.strictEqual(r.status, 1, `the run must exit 1, got ${r.status}\n${r.stdout}${r.stderr}`);
  assert.strictEqual(fs.readFileSync(cfgPath, 'utf8'), BROKEN, 'the malformed config was overwritten although its backup target is a link');
  assert.deepStrictEqual(fs.readdirSync(outside), [], 'a backup written through the link landed outside the project');
  const failLine = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).find((l) => l.startsWith('FAIL ') && l.includes(path.basename(cfgPath) + '.bak'));
  assert.ok(failLine, `no FAIL line names the backup target:\n${r.stdout}${r.stderr}`);
  assert.ok(failLine.includes('not a plain file'), `the refusal does not name the backup target as a non-file (a folder or a link): ${failLine}`);
  assert.ok(failLine.includes('nothing was written'), `the refusal line does not say nothing was written: ${failLine}`);
});

// ---- 29qx LOW 3 (the reviewer's INSPECT of T-74, instances 4 and 5): the migration's two write targets, each a FOLDER. Both legs pass on the
// refusal in targetRefusal. Under the reviewer's mutant N1 (that refusal line made dead) they go red: the proof is in scratchpad/29qx/b-v.md. ----
function migrationProject(t) {
  const { home, proj } = sandbox();
  t.after(() => clean(home, proj));
  fs.mkdirSync(path.join(proj, '.git')); // a project root for the walk, as scripts/lib/configure-migrate.test.mjs does
  const legacy = path.join(proj, '.coalledger.json');
  const LEGACY = '{ "language": "en" }\n';
  fs.writeFileSync(legacy, LEGACY);
  return { home, proj, legacy, LEGACY, newHome: path.join(proj, '.claude', 'coal', 'coalledger.json') };
}

test('29qx LOW 3 (a): a legacy config migrated with a FOLDER at <legacy>.bak is refused before the new home is written; the legacy file is kept', (t) => {
  const { home, proj, legacy, LEGACY, newHome } = migrationProject(t);
  fs.mkdirSync(legacy + '.bak');
  const r = run(['--updateCheckDays', '9'], { home, proj });
  assert.strictEqual(r.status, 1, `the run must exit 1, got ${r.status}\n${r.stdout}${r.stderr}`);
  assert.strictEqual(fs.existsSync(newHome), false, 'the new home was written although the backup target is a folder');
  assert.strictEqual(fs.readFileSync(legacy, 'utf8'), LEGACY, 'the legacy config changed');
  assert.ok(fs.statSync(legacy + '.bak').isDirectory(), 'the folder at the backup target was touched');
  const failLine = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).find((l) => l.startsWith('FAIL ') && l.includes(path.basename(legacy) + '.bak'));
  assert.ok(failLine, `no FAIL line names the backup target:\n${r.stdout}${r.stderr}`);
  assert.ok(failLine.includes('not a plain file'), `the refusal does not name the backup target as a non-file: ${failLine}`);
});

test('29qx LOW 3 (b): a new home that is a FOLDER is refused before anything is written; the legacy file and its backup are untouched', (t) => {
  const { home, proj, legacy, LEGACY, newHome } = migrationProject(t);
  fs.mkdirSync(newHome, { recursive: true });
  const r = run(['--updateCheckDays', '9'], { home, proj });
  assert.strictEqual(r.status, 1, `the run must exit 1, got ${r.status}\n${r.stdout}${r.stderr}`);
  assert.ok(fs.statSync(newHome).isDirectory(), 'the folder at the new home was touched');
  assert.strictEqual(fs.readFileSync(legacy, 'utf8'), LEGACY, 'the legacy config changed');
  assert.strictEqual(fs.existsSync(legacy + '.bak'), false, 'a backup was written before the refusal');
  const failLine = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).find((l) => l.startsWith('FAIL ') && l.includes(path.basename(newHome)));
  assert.ok(failLine, `no FAIL line names the new home:\n${r.stdout}${r.stderr}`);
  assert.ok(failLine.includes('not a plain file'), `the refusal does not name the new home as a non-file: ${failLine}`);
});
