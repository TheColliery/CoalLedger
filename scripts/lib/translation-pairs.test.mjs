// T-20 witness: doc-consistency's mechanical layer for DECLARED translation pairs. Each fixture is a real git repository
// with fixed committer dates, because the engine dates files from git's record and never from mtime. The CLI runs
// through SANDBOX_ENV (T-19). The config key's case rule is pinned here too: clampedRead must keep a path's case.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { clampedRead } from './config-schema.mjs';
import * as engine from './translation-pairs.mjs';
import { gitEnv } from './git-env.mjs';
import { SANDBOX_ENV } from '../test-sandbox.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, 'translation-pairs.mjs');
const TMP = fs.realpathSync.native(os.tmpdir());
const T_OLD = '2026-01-01T00:00:00Z';
const T_NEW = '2026-02-01T00:00:00Z';

function fixture(t) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(TMP, 'cl-tpairs-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }));
  return d;
}

// T-27 (29qx): a fixture git call sees no user or system git configuration. gitEnv strips the GIT_* family; on top of that HOME,
// USERPROFILE and XDG_CONFIG_HOME point at the sandbox, and GIT_CONFIG_NOSYSTEM is set, so no ambient ~/.gitconfig or system file shapes a fixture.
function fixtureGitEnv(d) {
  return { ...gitEnv(path.dirname(d)), HOME: SANDBOX_ENV.HOME, USERPROFILE: SANDBOX_ENV.USERPROFILE, XDG_CONFIG_HOME: SANDBOX_ENV.HOME, GIT_CONFIG_NOSYSTEM: '1' };
}

// A repository with its own .git, asserted before any git command runs against it.
function repo(t) {
  const d = fixture(t);
  execFileSync('git', ['init', '-q', d], { env: fixtureGitEnv(d), stdio: 'ignore' });
  assert.ok(fs.existsSync(path.join(d, '.git')), 'the fixture repository has its own .git');
  return d;
}

// One commit at `iso`; `files` is written before it. The author date is set with --date. Git reads the COMMITTER date
// only from GIT_COMMITTER_DATE, which the env policy does not let a fixture set, so a rebase copies the author date
// across: the record the engine reads (%cI) then carries the fixed date.
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'];
function commit(d, iso, files) {
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), body);
  }
  execFileSync('git', ['add', '-A'], { cwd: d, env: fixtureGitEnv(d), stdio: 'ignore' });
  execFileSync('git', [...ID, 'commit', '-q', '-m', 'change', `--date=${iso}`], { cwd: d, env: fixtureGitEnv(d), stdio: 'ignore' });
  execFileSync('git', [...ID, 'rebase', '-q', '--committer-date-is-author-date', '--root'], { cwd: d, env: fixtureGitEnv(d), stdio: 'ignore' });
}

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', env: SANDBOX_ENV });
}

function findings(root, pairs) {
  const r = run([`--root=${root}`, '--json', ...pairs.map((p) => `--pair=${p}`)]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).findings;
}

test('a counterpart last committed before its source is reported translation-older, with both dates and the rule text', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.th.md': 'th\n' });
  commit(d, T_NEW, { 'README.md': 'en\n' });
  const f = findings(d, ['README.md=README.th.md']);
  assert.equal(f.length, 1);
  assert.equal(f[0].check, 'translation-older');
  assert.equal(f[0].verdict, 'SUSPECTED');
  assert.equal(f[0].rule, 'translationPairs "README.md=README.th.md"');
  assert.equal(Date.parse(f[0].sourceDate), Date.parse(T_NEW));
  assert.equal(Date.parse(f[0].counterpartDate), Date.parse(T_OLD));
  const text = run([`--root=${d}`, '--pair=README.md=README.th.md']);
  assert.match(text.stdout, /"translation-older"/, 'the text output names the check through JSON.stringify');
});

test('a missing counterpart is reported translation-missing and never dated', (t) => {
  const d = repo(t);
  commit(d, T_NEW, { 'README.md': 'en\n' });
  const f = findings(d, ['README.md=README.th.md']);
  assert.deepEqual(f.map((x) => x.check), ['translation-missing']);
});

test('a counterpart committed after its source gives no finding', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.md': 'en\n' });
  commit(d, T_NEW, { 'README.th.md': 'th\n' });
  assert.deepEqual(findings(d, ['README.md=README.th.md']), []);
});

test('a source and its counterpart in one commit give no finding', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.md': 'en\n', 'README.th.md': 'th\n' });
  assert.deepEqual(findings(d, ['README.md=README.th.md']), []);
});

test('malformed pairs are refused as pair-invalid, one finding each, and never read', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.md': 'en\n', 'README.th.md': 'th\n' });
  const bad = ['README.md', 'README.md=', '=README.th.md', '../x.md=README.th.md', '/abs/README.md=README.th.md', 'docs\\README.md=README.th.md'];
  const f = findings(d, bad);
  assert.equal(f.length, bad.length);
  assert.ok(f.every((x) => x.check === 'pair-invalid'), JSON.stringify(f.map((x) => x.check)));
});

test('a missing source is reported pair-source-missing', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.th.md': 'th\n' });
  assert.deepEqual(findings(d, ['README.md=README.th.md']).map((x) => x.check), ['pair-source-missing']);
});

// T-23 (29qx): a counterpart that is a FOLDER is named as a folder. Before the fix every non-missing kind read "refused by the link rule".
test('T-23: a counterpart that is a FOLDER is reported as a folder, never as a link', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.md': 'en\n' });
  fs.mkdirSync(path.join(d, 'README.th.md'));
  const f = findings(d, ['README.md=README.th.md']);
  assert.deepEqual(f.map((x) => x.check), ['translation-missing']);
  assert.match(f[0].reason, /a folder/, f[0].reason);
  assert.doesNotMatch(f[0].reason, /link rule/, f[0].reason);
});

test('a folder with no .git is dated by no one: translation-undated, never translation-older', (t) => {
  const d = fixture(t);
  fs.writeFileSync(path.join(d, 'README.md'), 'en\n');
  fs.writeFileSync(path.join(d, 'README.th.md'), 'th\n');
  const f = findings(d, ['README.md=README.th.md']);
  assert.deepEqual(f.map((x) => x.check), ['translation-undated']);
  assert.match(f[0].reason, /git/);
});

test('a CRLF pair is dated and compared exactly like an LF pair', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.th.md': 'th\r\n' });
  commit(d, T_NEW, { 'README.md': 'en\r\n' });
  assert.deepEqual(findings(d, ['README.md=README.th.md']).map((x) => x.check), ['translation-older']);
});

test('a counterpart that is a folder link leaving the root is refused as translation-missing, never dated (capability-gated)', (t) => {
  const d = repo(t);
  const outside = fixture(t);
  fs.writeFileSync(path.join(outside, 'README.th.md'), 'th\n');
  commit(d, T_NEW, { 'README.md': 'en\n' });
  try {
    fs.symlinkSync(outside, path.join(d, 'th'), 'junction'); // made after the commit: the link itself is never tracked
  } catch {
    t.skip('this volume cannot make a folder link (probe: symlinkSync with junction failed)');
    return;
  }
  assert.deepEqual(findings(d, ['README.md=th/README.th.md']).map((x) => x.check), ['translation-missing']);
});

test('--root missing exits 2 with a usage line', () => {
  const r = run(['--json', '--pair=README.md=README.th.md']);
  assert.equal(r.status, 2, r.stdout);
});

test('clampedRead keeps the case of a translation pair while disabledCanaries still lowercases', () => {
  assert.deepEqual(clampedRead({ translationPairs: ['README.md=README.th.md'] }, 'translationPairs'), ['README.md=README.th.md']);
  assert.deepEqual(clampedRead({ disabledCanaries: ['Doc-Structure'] }, 'disabledCanaries'), ['doc-structure']);
});

// With no --pair the engine reads translationPairs from the project config itself, so a SKILL never has
// to paste a config value onto a shell line. A cloned repository writes that config, so the value is data here, never shell.
function configPairs(d, pairs) {
  commit(d, T_OLD, { 'a.md': '# a\n', '.claude/coal/coalledger.json': JSON.stringify({ translationPairs: pairs }) + '\n' });
}

test('with no --pair the pairs come from the project config, read from --root alone', (t) => {
  const d = repo(t);
  configPairs(d, ['a.md=b.md']);
  const r = run([`--root=${d}`, '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).findings.map((x) => x.check), ['translation-missing'], r.stdout);
});

test('a config value holding a command substitution is read as data: no shell runs and the marker is never written', (t) => {
  const d = repo(t);
  const marker = path.join(d, 'pwned').split(path.sep).join('/');
  const substOpen = String.fromCharCode(36, 40); // the two characters opening a command substitution, built here so the literal stays out of the text
  configPairs(d, ['a.md=' + substOpen + 'touch ' + marker + ').md']);
  const r = run([`--root=${d}`, '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(d, 'pwned')), false, 'the value ran in a shell');
  assert.deepEqual(JSON.parse(r.stdout).findings.map((x) => x.check), ['translation-missing'], r.stdout);
});

test('the command the built doc-consistency SKILL.md names reads the project config, with no value pasted into it', (t) => {
  const d = repo(t);
  configPairs(d, ['a.md=b.md']);
  const folder = path.join(SANDBOX_ENV.TMP, process.getuid ? `coalledger-${process.getuid()}` : 'coalledger');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(folder, 'run.json'), JSON.stringify({ root: d, docs: [] }));
  const skillDir = path.join(here, '..', '..', 'plugin', 'skills', 'doc-consistency');
  const md = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  const span = /`(cd "<skill base dir>" && node \.\/lib\/translation-pairs\.mjs[^`]*--list(?![-\w])[^`]*)`/.exec(md);
  assert.ok(span, 'the SKILL names the engine command in one code span');
  const cmd = span[1]
    .split('<skill base dir>').join(skillDir.split(path.sep).join('/'))
    .split('<project root>').join(d.split(path.sep).join('/'));
  const script = path.join(d, 'run-engine.sh');
  fs.writeFileSync(script, cmd + '\n');
  const r = spawnSync('bash', [script], { encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', env: SANDBOX_ENV });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(d, 'pwned')), false);
  assert.match(r.stdout, /translation-missing/, r.stdout);
});

// 29po X3 (T-108): a pair source reached through a junction to an outside folder gets the same report whether the source exists
// or not. Before the fix the reason says "missing" for an absent source and "refused by the link rule" for a present one.
test('29po X3: a pair source behind a junction outside the root gives the same report whether it exists or not (capability-gated)', (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(TMP, 'cl-29po-tp-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }));
  const repo = path.join(d, 'repo');
  const outside = path.join(d, 'outside');
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(repo, 'docs', 'b.md'), '# B\n');
  try { fs.symlinkSync(outside, path.join(repo, 'docs', 'sub'), 'junction'); } catch { t.skip('this volume cannot make a folder junction (probe: symlinkSync with junction failed)'); return; }
  const run = () => spawnSync(process.execPath, [CLI, '--json', `--root=${repo}`, '--pair=docs/sub/a.md=docs/b.md'],
    { encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', env: SANDBOX_ENV });
  const target = path.join(outside, 'a.md');
  fs.writeFileSync(target, '# A\n');
  const present = run();
  fs.rmSync(target);
  const absent = run();
  assert.equal(absent.status, present.status, 'the same exit code');
  assert.equal(absent.stdout, present.stdout, 'the same report for an absent and a present source behind the junction');
});

// LOW 2 (29qx bounce 1, CW-110): the reason names each kind. Mutant K2 (kindWord's missing branch removed) and K3 (the source-side reason
// put back to the old two-way expression) each make one of these legs red.
test('LOW 2 (a): a MISSING counterpart says (missing) in its reason, never a link', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.md': 'en\n' });
  const f = findings(d, ['README.md=README.th.md']);
  assert.deepEqual(f.map((x) => x.check), ['translation-missing']);
  assert.match(f[0].reason, /\(missing\)/, f[0].reason);
  assert.doesNotMatch(f[0].reason, /link rule/, f[0].reason);
});

test('LOW 2 (b): a FOLDER source says a folder in its reason, never a link', (t) => {
  const d = repo(t);
  commit(d, T_OLD, { 'README.th.md': 'th\n' });
  fs.mkdirSync(path.join(d, 'README.md'));
  const f = findings(d, ['README.md=README.th.md']);
  assert.deepEqual(f.map((x) => x.check), ['pair-source-missing']);
  assert.match(f[0].reason, /a folder/, f[0].reason);
  assert.doesNotMatch(f[0].reason, /link rule/, f[0].reason);
});

// --- 65s1 (a): the engine reads the head itself and asks git from its own repository ---------------------------------
// The counterpart committed first (T_OLD), the source after it (T_NEW): an older counterpart is the finding that carries both dates.
function olderCounterpart(t) {
  const d = repo(t);
  commit(d, T_OLD, { 'b.md': 'counterpart\n' });
  commit(d, T_NEW, { 'a.md': 'source\n' });
  const head = execFileSync('git', [...ID, 'rev-parse', 'HEAD'], { cwd: d, env: fixtureGitEnv(d), encoding: 'utf8' }).trim();
  return { d, head };
}
const headRef = (d) => fs.readFileSync(path.join(d, '.git', 'HEAD'), 'utf8').replace(/^ref: /, '').trim();

test('a head on a branch with a loose ref is dated: an older counterpart is reported with both dates', (t) => {
  const { d } = olderCounterpart(t);
  const [f] = engine.checkTranslationPairs(d, ['a.md=b.md']);
  assert.equal(f.check, 'translation-older');
  assert.equal(Date.parse(f.sourceDate), Date.parse(T_NEW));
  assert.equal(Date.parse(f.counterpartDate), Date.parse(T_OLD));
});

test('a branch whose only ref is in packed-refs is dated the same way', (t) => {
  const { d, head } = olderCounterpart(t);
  const ref = headRef(d);
  fs.rmSync(path.join(d, '.git', ...ref.split('/')));
  fs.writeFileSync(path.join(d, '.git', 'packed-refs'), `${head} ${ref}\n`);
  const [f] = engine.checkTranslationPairs(d, ['a.md=b.md']);
  assert.equal(f.check, 'translation-older');
});

test('a detached head is dated from the id it holds', (t) => {
  const { d, head } = olderCounterpart(t);
  fs.writeFileSync(path.join(d, '.git', 'HEAD'), `${head}\n`);
  const [f] = engine.checkTranslationPairs(d, ['a.md=b.md']);
  assert.equal(f.check, 'translation-older');
});

// Each cell mutates a fresh repository into one shape the reader refuses. Every one is undated, never older.
const UNDATED_CELLS = [
  ['.git is a file', (d) => { fs.renameSync(path.join(d, '.git'), path.join(d, 'moved-git')); fs.writeFileSync(path.join(d, '.git'), 'gitdir: moved-git\n'); }],
  ['commondir is present', (d) => fs.writeFileSync(path.join(d, '.git', 'commondir'), '.\n')],
  ['shallow is present', (d) => fs.writeFileSync(path.join(d, '.git', 'shallow'), `${'a'.repeat(40)}\n`)],
  ['alternates is present', (d) => { fs.mkdirSync(path.join(d, '.git', 'objects', 'info'), { recursive: true }); fs.writeFileSync(path.join(d, '.git', 'objects', 'info', 'alternates'), '/nowhere\n'); }],
  ['HEAD is a 64-hex id', (d) => fs.writeFileSync(path.join(d, '.git', 'HEAD'), `${'a'.repeat(64)}\n`)],
  ['HEAD names a branch that does not exist', (d) => fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'ref: refs/heads/no-such-branch\n')],
  ['HEAD names an odd ref', (d) => fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'ref: refs/heads/a..b\n')],
  ['HEAD is a short id', (d) => fs.writeFileSync(path.join(d, '.git', 'HEAD'), `${fs.readFileSync(path.join(d, '.git', ...headRef(d).split('/')), 'utf8').slice(0, 12)}\n`)],
  ['HEAD names a dotted branch', (d) => { fs.copyFileSync(path.join(d, '.git', ...headRef(d).split('/')), path.join(d, '.git', 'refs', 'heads', '.x')); fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'ref: refs/heads/.x\n'); }],
];
for (const [label, mutate] of UNDATED_CELLS) {
  test(`undated, never older: ${label}`, (t) => {
    const { d } = olderCounterpart(t);
    mutate(d);
    const [f] = engine.checkTranslationPairs(d, ['a.md=b.md']);
    assert.equal(f.check, 'translation-undated');
    assert.match(f.reason, /undated/);
  });
}

test('the engine leaves no coalledger-git- folder in the temp folder after a run', (t) => {
  const { d } = olderCounterpart(t);
  const tmp = fixture(t);
  const r = spawnSync(process.execPath, [CLI, `--root=${d}`, '--pair=a.md=b.md', '--json'], {
    env: { ...process.env, HOME: SANDBOX_ENV.HOME, USERPROFILE: SANDBOX_ENV.USERPROFILE, TMP: tmp, TEMP: tmp, TMPDIR: tmp }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).findings[0].check, 'translation-older');
  assert.deepEqual(fs.readdirSync(tmp).filter((n) => n.startsWith('coalledger-git-')), []);
});

test('findGit answers null when PATH names nothing it accepts (case 1)', (t) => {
  const d = olderCounterpart(t).d;
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  fs.writeFileSync(path.join(d, name), process.platform === 'win32' ? '' : '#!/bin/sh\nexit 1\n');
  if (process.platform !== 'win32') fs.chmodSync(path.join(d, name), 0o755);
  assert.equal(engine.findGit(d, { PATH: d }), null);
});

for (const [label, shape] of [
  ['case 2', (d, link) => { fs.symlinkSync(d, link, 'junction'); return [link, path.join(d, 'bin')]; }],
  ['case 3', (d, link) => { fs.symlinkSync(path.join(d, 'bin'), link, 'junction'); return [d, link]; }],
]) {
  test(`findGit answers null when PATH names nothing it accepts (${label})`, (t) => {
    const d = fixture(t);
    const link = path.join(fixture(t), 'link');
    fs.mkdirSync(path.join(d, 'bin'));
    fs.writeFileSync(path.join(d, 'bin', process.platform === 'win32' ? 'git.exe' : 'git'), '', { mode: 0o755 });
    let pair;
    try { pair = shape(d, link); } catch (e) { t.skip(`this volume cannot make a folder link (${e.code})`); return; }
    const [root, entry] = pair;
    assert.equal(engine.findGit(root, { PATH: entry }), null);
  });
}

// --- 65s1-code2 point 4: the programs the check starts, and a project settings file that cannot be parsed ---------------
const START_RECORDER = [
  "import cp from 'node:child_process';",
  "import fs from 'node:fs';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "const log = process.env.LEDGER_TEST_START_LOG;",
  "for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {",
  "  const orig = cp[name];",
  "  cp[name] = function (...args) {",
  "    const opts = args.find((a, i) => i > 0 && a && typeof a === 'object' && !Array.isArray(a)) || {};",
  "    fs.appendFileSync(log, JSON.stringify({ file: String(args[0]), cwd: opts.cwd ?? null }) + '\\n');",
  "    return orig.apply(this, args);",
  "  };",
  "}",
  "syncBuiltinESMExports();",
  "",
].join('\n');

test('every program the check starts is an absolute path outside the project, with a working folder outside it', (t) => {
  const { d } = olderCounterpart(t);
  const rec = fixture(t);
  const tmp = fixture(t);
  const recorder = path.join(rec, 'recorder.mjs');
  const log = path.join(rec, 'starts.jsonl');
  fs.writeFileSync(recorder, START_RECORDER);
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(recorder).href, CLI, `--root=${d}`, '--pair=a.md=b.md', '--json'], {
    env: { ...process.env, HOME: SANDBOX_ENV.HOME, USERPROFILE: SANDBOX_ENV.USERPROFILE, TMP: tmp, TEMP: tmp, TMPDIR: tmp, LEDGER_TEST_START_LOG: log }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).findings[0].check, 'translation-older');
  const starts = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(starts.length >= 1, 'the recorder saw at least one program start');
  const projectReal = fs.realpathSync.native(d);
  const under = (p) => { const rel = path.relative(projectReal, p); return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)); };
  for (const s of starts) {
    assert.ok(path.isAbsolute(s.file), `a program is named by an absolute path: ${s.file}`);
    assert.equal(under(fs.realpathSync.native(s.file)), false, `a program outside the project: ${s.file}`);
    assert.ok(s.cwd, 'a working folder is set for each program start');
    const cwdReal = path.join(fs.realpathSync.native(path.dirname(s.cwd)), path.basename(s.cwd));
    assert.equal(under(cwdReal), false, `a working folder outside the project: ${s.cwd}`);
  }
});

test('a project whose settings file cannot be parsed still has its dates', (t) => {
  const { d } = olderCounterpart(t);
  fs.appendFileSync(path.join(d, '.git', 'config'), 'this is plain words, not a settings file\n');
  const [f] = engine.checkTranslationPairs(d, ['a.md=b.md']);
  assert.equal(f.check, 'translation-older');
  assert.equal(Date.parse(f.sourceDate), Date.parse(T_NEW));
});

test('a leftover temp folder does not cost the findings', (t) => {
  const { d } = olderCounterpart(t);
  const tmp = fixture(t);
  const saved = ['TMP', 'TEMP', 'TMPDIR'].map((k) => [k, process.env[k]]);
  t.after(() => { for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  for (const [k] of saved) process.env[k] = tmp;
  const realRm = fs.rmSync;
  const leftovers = () => (fs.existsSync(tmp) ? fs.readdirSync(tmp).filter((n) => n.startsWith('coalledger-git-')) : []);
  t.after(() => { for (const n of leftovers()) realRm(path.join(tmp, n), { recursive: true, force: true }); });
  t.mock.method(fs, 'rmSync', (target, options) => {
    if (path.basename(String(target)).startsWith('coalledger-git-')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return realRm(target, options);
  });
  const [f] = engine.checkTranslationPairs(d, ['a.md=b.md']);
  assert.equal(f.check, 'translation-older');
  assert.equal(leftovers().length, 1);
});
