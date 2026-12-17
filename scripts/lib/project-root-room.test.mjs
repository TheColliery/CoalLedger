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
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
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
  const repo = REPO;
  const source = fs.readFileSync(path.join(repo, 'scripts', 'lib', 'project-root.cjs'));
  const copies = [
    path.join(repo, 'plugin', 'scripts', 'lib', 'project-root.cjs'),
    ...['doc-consistency', 'doc-quality', 'doc-leak'].map((s) => path.join(repo, 'plugin', 'skills', s, 'lib', 'project-root.cjs')),
  ];
  for (const c of copies) assert.deepEqual(fs.readFileSync(c), source, `${path.relative(repo, c)} differs from scripts/lib/project-root.cjs`);
});

// every line configNotices returns goes through oneLine, not only the NOT READ line. The
// LEGACY, UNREADABLE and IGNORED lines carry folder names too. A folder name holding U+2028 must not split a line.
test('a folder name with U+2028 is one line in every notice configNotices returns', async (t) => {
  const { configNotices } = await import('./config-load.mjs');
  const { base, home } = sandbox(t);
  const start = mk(path.join(base, 'outside', 'pro\u2028j'));
  fs.writeFileSync(path.join(start, '.coalledger.json'), '{}\n');
  const lines = configNotices(start, home);
  assert.equal(lines.some((l) => l.includes('LEGACY')), true, 'the cell must produce a LEGACY line to test');
  for (const l of lines) assert.equal(/[\u2028\u2029\r\n]/.test(l), false, `split line: ${JSON.stringify(l).slice(0, 160)}`);
});

// Spawned hook cells. Each spawn gets a sandboxed home and temp folder, cleared CLAUDE_* variables and a
// kill-timeout, and runs the real entry file. Every folder is made with mkdtemp under the OS temp folder and removed by
// the cell's own t.after; none of them is inside the live git tree.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCTRACK = path.join(REPO, 'hooks', 'coalledger-doctrack.js');
const SPAWN_MS = 20000;

function sandboxEnv(home, tmp) {
  return { ...process.env, HOME: home, USERPROFILE: home, TEMP: tmp, TMP: tmp, TMPDIR: tmp,
    CLAUDE_CONFIG_DIR: '', CLAUDE_PROJECT_DIR: '', CLAUDE_PLUGIN_ROOT: '' };
}
function spawnHook(script, input, env, cwd = undefined) {
  return spawnSync(process.execPath, [script], { input: JSON.stringify(input), encoding: 'utf8', timeout: SPAWN_MS, env, cwd, windowsHide: true });
}
// A junction on Windows, a directory symlink elsewhere. Returns false when neither can be made here.
function tryLink(target, link) {
  try { fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir'); return true; } catch { return false; }
}

// a temp folder reached through a link. The file is absent, so physicalFile falls back to the lexical
// path and the old isUnderTmpdir compared one spelling with the other. A scratch doc under the link, in a project outside
// temp, must stay excluded: no coalledger-<sid>.docs is written in the real temp folder.
test('a scratch doc under a linked temp folder is excluded when its project is outside temp', (t) => {
  const { base, home } = sandbox(t);
  const tmpReal = mk(path.join(base, 'tmpreal'));
  const link = path.join(base, 'link');
  if (!tryLink(tmpReal, link)) { t.skip('neither a junction nor a directory symlink can be made here'); return; }
  const proj = mk(path.join(base, 'proj'));
  mk(path.join(proj, '.git'));
  const input = { tool_input: { file_path: path.join(link, 'scratch', 'README.md') }, cwd: proj, session_id: 'r2excl' };
  const r = spawnHook(DOCTRACK, input, sandboxEnv(home, link));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(tmpReal, 'coalledger-r2excl.docs')), false, 'the scratch doc was recorded');
});

// Guard for repair 2: the same link, a project under temp too: the doc is tracked (both sides are under temp).
test('a doc under a linked temp folder is tracked when its project is under temp too', (t) => {
  const { base, home } = sandbox(t);
  const tmpReal = mk(path.join(base, 'tmpreal'));
  const link = path.join(base, 'link');
  if (!tryLink(tmpReal, link)) { t.skip('neither a junction nor a directory symlink can be made here'); return; }
  const proj = mk(path.join(tmpReal, 'proj'));
  mk(path.join(proj, '.git'));
  const input = { tool_input: { file_path: path.join(link, 'proj', 'README.md') }, cwd: path.join(link, 'proj'), session_id: 'r2track' };
  const r = spawnHook(DOCTRACK, input, sandboxEnv(home, link));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(tmpReal, 'coalledger-r2track.docs')), true, 'the doc under temp with a temp project was not tracked');
});

// Pins: the three files' git blob ids, computed here with node:crypto (sha1 of "blob <length>\0" + the LF bytes).
// The NUL is built from a code point, never typed.
function gitBlob(file) {
  const body = fs.readFileSync(file).toString('utf8').replace(/\r\n/g, '\n');
  const bytes = Buffer.from(body, 'utf8');
  const header = Buffer.from(`blob ${bytes.length}${String.fromCodePoint(0)}`, 'utf8');
  return createHash('sha1').update(Buffer.concat([header, bytes])).digest('hex');
}
// project-root.cjs has CoalHearth's lib/project-root.js bytes under another extension, because the skill folders are
// copied into users' projects, where a .js file under a "type": "module" package.json loads as an ES module. The pin is the CJS copy's own.
test('the walk, its owner test and its stand-in carry the pinned git blob ids', () => {
  assert.equal(gitBlob(path.join(REPO, 'scripts', 'lib', 'project-root.cjs')), '4dadee89b4af21d5641769d3f355dc790b104814');
  assert.equal(gitBlob(path.join(REPO, 'scripts', 'lib', 'project-root-owner.test.js')), '7ac5bf07746bcb853018d7582077271ac247c7fc');
  assert.equal(gitBlob(path.join(REPO, 'scripts', 'lib', 'owner-stand-in.cjs')), '8aa05acf2574beddebb5175bd26a9ff3d2fb32a8');
});

// An empty home gives a defined answer and no throw.
test('an empty home string gives the start folder and does not throw', (t) => {
  const { base } = sandbox(t);
  const start = mk(path.join(base, 'outside', 'proj'));
  assert.doesNotThrow(() => findProjectRoot(start, ''));
  assert.equal(findProjectRoot(start, ''), real(start));
});

// Home given by a junction (or a directory symlink) is the same folder as the real home.
test('home given through a link is the same home: a config above it is not read', (t) => {
  const { base, home } = sandbox(t);
  const link = path.join(base, 'homelink');
  if (!tryLink(home, link)) { t.skip('neither a junction nor a directory symlink can be made here'); return; }
  config(path.join(base, '.coalledger.json'));
  const start = mk(path.join(home, 'proj'));
  assert.equal(findProjectRoot(start, link), real(start));
});

// The .git form of the NOT READ notice: the folder above holds a .git the runner does not own.
test('a .git above the start folder that is not yours is named in the NOT READ line', async (t) => {
  const { configNotices } = await import('./config-load.mjs');
  const { base, home } = sandbox(t);
  const outer = mk(path.join(base, 'outside', 'outer'));
  mk(path.join(outer, '.git'));
  const start = mk(path.join(outer, 'sub'));
  const lines = asOwner(OTHER, () => configNotices(start, home));
  assert.equal(lines.some((l) => l.includes('has a .git but could not be confirmed as yours')), true, JSON.stringify(lines));
});

// Home is the top folder of the disk the sandbox sits on. A legacy config lies above the start folder, outside home,
// and the notice must name the top-folder wording for it. The cell runs on every disk and never skips.
test('a home at the top folder of its own disk is named in the notice wording', async (t) => {
  const { configNotices } = await import('./config-load.mjs');
  const { base } = sandbox(t);
  const here = path.parse(base).root;
  mk(path.join(base, 'outside'));
  config(path.join(base, 'outside', '.coalledger.json'));
  const start = mk(path.join(base, 'outside', 'proj'));
  const lines = configNotices(start, here);
  assert.equal(lines.some((l) => l.includes('top folder of the disk')), true, JSON.stringify(lines));
});

// Two roots, no second drive: the walk's stop-at-home result does not depend on the drive letter, so a cross-root home
// is asserted on Windows only (other systems have no second root to name). Skipped by name elsewhere.
test('home and start on different drives: the start folder is the project (second drive needed)', (t) => {
  const { base } = sandbox(t);
  const other = ['D', 'E', 'F', 'G', 'H'].map((l) => `${l}:\\`).find((r) => fs.existsSync(r) && r.toUpperCase() !== path.parse(base).root.toUpperCase());
  if (!other) { t.skip('no second drive letter on this machine'); return; }
  const start = mk(path.join(base, 'outside', 'proj'));
  config(path.join(base, 'outside', '.coalledger.json'));
  assert.equal(findProjectRoot(start, path.join(other, 'nohome-probe')), real(start));
});

test('home given by its 8.3 short name: a config above home is not read, as with the long name', (t) => {
  const { base, home } = sandbox(t);
  // Probe: ask cmd for the short name of the home folder. A volume that makes none gives back the long name, and the cell skips by name.
  const probe = spawnSync('cmd', ['/d', '/c', 'for %A in ("' + home + '") do @echo %~sA'], { encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
  const short = (probe.stdout || '').trim();
  if (!short || path.resolve(short).toLowerCase() === path.resolve(home).toLowerCase()) { t.skip('the volume gives this folder no 8.3 short name'); return; }
  config(path.join(base, '.coalledger.json'));
  const start = mk(path.join(home, 'proj'));
  assert.equal(findProjectRoot(start, short), real(start));
});

// configure.mjs as a real spawn: started outside home below a folder that holds a root legacy config and no .git.
// It writes the project config under the start folder; the folder above keeps its legacy file byte for byte, and nothing is moved.
test('configure.mjs writes under the start folder and leaves the folder above byte-equal', (t) => {
  const { base, home } = sandbox(t);
  const outer = mk(path.join(base, 'outside'));
  const legacy = path.join(outer, '.coalledger.json');
  fs.writeFileSync(legacy, '{"language":"en"}\n');
  const before = fs.readFileSync(legacy);
  const start = mk(path.join(outer, 'proj'));
  const outerListing = fs.readdirSync(outer).sort();
  const r = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'configure.mjs'), '--language', 'en'], {
    cwd: start, encoding: 'utf8', timeout: SPAWN_MS, env: sandboxEnv(home, path.join(base, 'tmp')), windowsHide: true,
  });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(fs.existsSync(path.join(start, '.claude', 'coal', 'coalledger.json')), true, 'no project config written under the start folder');
  assert.deepEqual(fs.readFileSync(legacy), before, 'the folder above its legacy config changed');
  assert.deepEqual(fs.readdirSync(outer).sort(), outerListing, 'the folder above gained or lost an entry');
});

// The doctrack hook with a .git above its temp folder, through the owner stand-in as a preload. The .git sits in
// `base`, outside the temp folder, and the start folder is under it. Owned: the project is `base`, outside temp, so a scratch
// doc is excluded. Not owned: the project is the start folder, under temp, so the doc is recorded.
function doctrackGitCell(t, script, owned) {
  const { base, home } = sandbox(t);
  mk(path.join(base, '.git'));
  const tmpReal = mk(path.join(base, 'tmpreal'));
  const start = mk(path.join(tmpReal, 'sub'));
  const uids = { [norm(base)]: owned ? RUNNER : OTHER, [norm(path.join(base, '.git'))]: owned ? RUNNER : OTHER };
  const pre = stand.preloadOptions(base, { runner: RUNNER, uids });
  const env = stand.withOptions(sandboxEnv(home, tmpReal), pre);
  const input = { tool_input: { file_path: path.join(start, 'README.md') }, cwd: start, session_id: owned ? 'gitown' : 'gitother' };
  const r = spawnHook(script, input, env);
  assert.equal(r.status, 0, r.stderr);
  const recorded = fs.existsSync(path.join(tmpReal, `coalledger-${input.session_id}.docs`));
  assert.equal(recorded, !owned, owned ? 'an owned .git above the temp folder did not exclude the scratch doc' : 'a .git the runner does not own was trusted');
}
const norm = (p) => String(p).split('\\').join('/');
test('doctrack (hooks/): an owned .git above the temp folder marks the project outside temp: the scratch doc is excluded', (t) => {
  doctrackGitCell(t, DOCTRACK, true);
});
test('doctrack (hooks/): a .git the runner does not own above the temp folder does not mark the project: the doc is recorded', (t) => {
  doctrackGitCell(t, DOCTRACK, false);
});
const PLUGIN_DOCTRACK = path.join(REPO, 'plugin', 'hooks', 'coalledger-doctrack.js');
test('doctrack (plugin/hooks/): an owned .git above the temp folder excludes the scratch doc', (t) => {
  doctrackGitCell(t, PLUGIN_DOCTRACK, true);
});
test('doctrack (plugin/hooks/): a .git the runner does not own above the temp folder does not mark the project', (t) => {
  doctrackGitCell(t, PLUGIN_DOCTRACK, false);
});

// The doctrack hook with the temp folder INSIDE home. Every cell asserts a POSITIVE state: the
// coalledger-<sid>.docs file exists and names the doc. A hook that swallows an error records nothing, so an absent file or
// a missing name fails the cell in the direction it is written for. The scratch cell also records a doc in its project
// outside temp, so its "not recorded" half can only pass when the hook really ran.
function docsRecorded(tmp, sid) {
  try { return fs.readFileSync(path.join(tmp, `coalledger-${sid}.docs`), 'utf8'); } catch { return null; }
}
for (const [label, script] of [['hooks/', DOCTRACK], ['plugin/hooks/', PLUGIN_DOCTRACK]]) {
  test(`doctrack (${label}) inside home: a doc in a project marked by .git under the temp folder is recorded`, (t) => {
    const { home } = sandbox(t);
    const tmp = mk(path.join(home, 'tmp'));
    const proj = mk(path.join(tmp, 'proj'));
    mk(path.join(proj, '.git'));
    fs.writeFileSync(path.join(proj, 'README.md'), 'x\n');
    const r = spawnHook(script, { tool_input: { file_path: path.join(proj, 'README.md') }, cwd: proj, session_id: 'c3git' }, sandboxEnv(home, tmp));
    assert.equal(r.status, 0, r.stderr);
    const docs = docsRecorded(tmp, 'c3git');
    assert.notEqual(docs, null, 'no coalledger-c3git.docs was written: the hook recorded nothing');
    assert.equal(docs.includes('README.md'), true, `the doc was not recorded: ${JSON.stringify(docs)}`);
  });
  test(`doctrack (${label}) inside home: a doc in a project marked by .claude/coal/coalledger.json alone is recorded`, (t) => {
    const { home } = sandbox(t);
    const tmp = mk(path.join(home, 'tmp'));
    const proj = mk(path.join(tmp, 'proj'));
    config(path.join(proj, '.claude', 'coal', 'coalledger.json'));
    fs.writeFileSync(path.join(proj, 'README.md'), 'x\n');
    const r = spawnHook(script, { tool_input: { file_path: path.join(proj, 'README.md') }, cwd: proj, session_id: 'c3cfg' }, sandboxEnv(home, tmp));
    assert.equal(r.status, 0, r.stderr);
    const docs = docsRecorded(tmp, 'c3cfg');
    assert.notEqual(docs, null, 'no coalledger-c3cfg.docs was written: the hook recorded nothing');
    assert.equal(docs.includes('README.md'), true, `the doc was not recorded: ${JSON.stringify(docs)}`);
  });
  test(`doctrack (${label}) inside home: a scratch doc in temp is NOT recorded when its session's project is outside temp, and that project's own doc is`, (t) => {
    const { home } = sandbox(t);
    const tmp = mk(path.join(home, 'tmp'));
    const work = mk(path.join(home, 'work'));
    mk(path.join(work, '.git'));
    const env = sandboxEnv(home, tmp);
    fs.writeFileSync(path.join(work, 'proj.md'), 'x\n');
    fs.mkdirSync(path.join(tmp, 'scratch'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'scratch', 'scratch.md'), 'x\n');
    const sid = 'c3scr';
    const scratch = spawnHook(script, { tool_input: { file_path: path.join(tmp, 'scratch', 'scratch.md') }, cwd: work, session_id: sid }, env);
    assert.equal(scratch.status, 0, scratch.stderr);
    const own = spawnHook(script, { tool_input: { file_path: path.join(work, 'proj.md') }, cwd: work, session_id: sid }, env);
    assert.equal(own.status, 0, own.stderr);
    const docs = docsRecorded(tmp, sid);
    assert.notEqual(docs, null, 'the hook recorded nothing at all, not even the project doc');
    assert.equal(docs.includes('proj.md'), true, `the project's own doc was not recorded: ${JSON.stringify(docs)}`);
    assert.equal(docs.includes('scratch.md'), false, 'the scratch doc in temp was recorded');
    // The walk itself, inside temp: a project under temp with its own .git records its doc.
    const inTmp = mk(path.join(tmp, 'inproj'));
    mk(path.join(inTmp, '.git'));
    fs.writeFileSync(path.join(inTmp, 'inproj.md'), 'x\n');
    const walk = spawnHook(script, { tool_input: { file_path: path.join(inTmp, 'inproj.md') }, cwd: inTmp, session_id: sid }, env);
    assert.equal(walk.status, 0, walk.stderr);
    assert.equal(docsRecorded(tmp, sid).includes('inproj.md'), true, 'a project under temp did not record its doc: the walk did not run');
  });
}

// The two conductors, each copy, through the real entry file. Outside home the config above the start
// folder is not read: the offers print and exactly one NOT READ line names it. The same config in the start folder, or above
// it inside home, is read: silent.
const CONDUCTOR_COPIES = [['hooks/', path.join(REPO, 'hooks')], ['plugin/hooks/', path.join(REPO, 'plugin', 'hooks')]];
const CONDUCTORS = [['Claude Code', 'coalledger-conductor.js', 'cc'], ['Antigravity', 'ag-conductor.js', 'ag']];
let conductorCall = 0;
function conductorInput(kind, start) {
  if (kind !== 'ag') return {};
  conductorCall += 1;
  return { conversationId: `c3ag${process.pid}x${conductorCall}`, workspacePaths: [start] };
}
for (const [copy, dir] of CONDUCTOR_COPIES) {
  for (const [name, file, kind] of CONDUCTORS) {
    const script = path.join(dir, file);
    test(`${name} conductor (${copy}) outside home: the config above is not read, the offers print, one NOT READ line`, (t) => {
      const { base, home } = sandbox(t);
      const above = mk(path.join(base, 'outside', 'above'));
      config(path.join(above, '.claude', 'coal', 'coalledger.json'));
      fs.writeFileSync(path.join(above, '.claude', 'coal', 'coalledger.json'), '{"coalledgerMode":"off"}\n');
      const start = mk(path.join(above, 'mid', 'start'));
      const tmp = mk(path.join(base, 'tmp'));
      const r = spawnHook(script, conductorInput(kind, start), sandboxEnv(home, tmp), start);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.length > 0, true, 'no offers printed: the config above was read');
      assert.equal((r.stdout.match(/NOT READ: /g) || []).length, 1, 'the NOT READ line is not there exactly once');
    });
    test(`${name} conductor (${copy}) outside home: the same config in the start folder itself is read: silent`, (t) => {
      const { base, home } = sandbox(t);
      const start = mk(path.join(base, 'outside', 'start'));
      fs.mkdirSync(path.join(start, '.claude', 'coal'), { recursive: true });
      fs.writeFileSync(path.join(start, '.claude', 'coal', 'coalledger.json'), '{"coalledgerMode":"off"}\n');
      const tmp = mk(path.join(base, 'tmp'));
      const r = spawnHook(script, conductorInput(kind, start), sandboxEnv(home, tmp), start);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.trim(), '', `the config in the start folder was not read: ${r.stdout.slice(0, 120)}`);
    });
    test(`${name} conductor (${copy}) inside home: the config above the start folder is read: silent`, (t) => {
      const { base, home } = sandbox(t);
      const above = mk(path.join(home, 'above'));
      fs.mkdirSync(path.join(above, '.claude', 'coal'), { recursive: true });
      fs.writeFileSync(path.join(above, '.claude', 'coal', 'coalledger.json'), '{"coalledgerMode":"off"}\n');
      const start = mk(path.join(above, 'mid', 'start'));
      const tmp = mk(path.join(base, 'tmp'));
      const r = spawnHook(script, conductorInput(kind, start), sandboxEnv(home, tmp), start);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.trim(), '', `the config above was not read inside home: ${r.stdout.slice(0, 120)}`);
    });
  }
}

// The walk stops at home. An owned .git ABOVE home is never read: a start folder inside home with no marker of
// its own is the project.
test('inside home, an owned .git above home is not read: the start folder is the project', (t) => {
  const { base, home } = sandbox(t);
  mk(path.join(base, '.git'));
  const start = mk(path.join(home, 'proj', 'sub'));
  const found = asOwner(RUNNER, () => findProjectRoot(start, home));
  assert.equal(found, real(start), 'the walk went past home to the .git above it');
});

// Two notices at once, a config above that no longer counts and a stray coalledger.json in the start folder. The
// NOT READ line is the first line, and the stray file's own line follows it.
test('two notices at once: the NOT READ line is first and the stray file is named after it', async (t) => {
  const { configNotices } = await import('./config-load.mjs');
  const { base, home } = sandbox(t);
  config(path.join(base, 'outside', '.coalledger.json'));
  const start = mk(path.join(base, 'outside', 'proj'));
  fs.writeFileSync(path.join(start, 'coalledger.json'), '{}\n');
  const lines = configNotices(start, home);
  assert.equal(lines.length >= 2, true, JSON.stringify(lines));
  assert.equal(lines.some((l) => l.includes('IGNORED:')), true, 'the stray file is not named');
  assert.match(lines[0], /^\[CoalLedger\] NOT READ: /, JSON.stringify(lines[0]));
});

// The drift-stop hook, both copies. The start folder is outside home; MEMORY.md is only in the folder above it.
// The root is the folder above only when a .git there is the runner's: then the reminder is a systemMessage. With no .git, or
// one another owner holds, the root is the start folder, which has no MEMORY.md: the output is exactly {}.
const DRIFT_COPIES = [['hooks/', path.join(REPO, 'hooks')], ['plugin/hooks/', path.join(REPO, 'plugin', 'hooks')]];
function driftCell(t, script, { git, owned }) {
  const { base, home } = sandbox(t);
  const above = mk(path.join(base, 'outside', 'above'));
  fs.writeFileSync(path.join(above, 'MEMORY.md'), '# memory\n');
  const start = mk(path.join(above, 'start'));
  const tmp = mk(path.join(base, 'tmp'));
  const sid = git ? (owned ? 'druown' : 'droth') : 'drnone';
  fs.writeFileSync(path.join(tmp, `coalledger-${sid}.docs`), 'x\n');
  let env = sandboxEnv(home, tmp);
  if (git) {
    mk(path.join(above, '.git'));
    const uids = { [norm(above)]: owned ? RUNNER : OTHER, [norm(path.join(above, '.git'))]: owned ? RUNNER : OTHER };
    env = stand.withOptions(env, stand.preloadOptions(base, { runner: RUNNER, uids }));
  }
  const r = spawnHook(script, { session_id: sid, cwd: start }, env, base);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
for (const [copy, dir] of DRIFT_COPIES) {
  const script = path.join(dir, 'coalledger-drift-stop.js');
  test(`drift-stop (${copy}) with no .git above: the output is exactly {}`, (t) => {
    assert.equal(driftCell(t, script, { git: false }), '{}');
  });
  test(`drift-stop (${copy}) with a .git above that the runner owns: a systemMessage`, (t) => {
    const out = driftCell(t, script, { git: true, owned: true });
    const parsed = JSON.parse(out);
    assert.equal(typeof parsed.systemMessage, 'string', `no systemMessage: ${out.slice(0, 120)}`);
    assert.equal(parsed.systemMessage.length > 0, true);
  });
  test(`drift-stop (${copy}) with the same .git given to another owner: exactly {}`, (t) => {
    assert.equal(driftCell(t, script, { git: true, owned: false }), '{}');
  });
}

// A real project with .git, reached through a link that sits in the temp folder, with the session folder at the linked path:
// the project is outside temp (its real place is not under it), so its doc IS recorded.
const LINKED_PROJECT_COPIES = [['hooks/', DOCTRACK], ['plugin/hooks/', PLUGIN_DOCTRACK]];
for (const [label, script] of LINKED_PROJECT_COPIES) {
  test(`doctrack (${label}) a project reached through a link in the temp folder: its doc is recorded`, (t) => {
    const { base, home } = sandbox(t);
    const tmp = mk(path.join(base, 'tmpreal'));
    const realProj = mk(path.join(base, 'realproj'));
    mk(path.join(realProj, '.git'));
    fs.writeFileSync(path.join(realProj, 'README.md'), 'x\n');
    const link = path.join(tmp, 'projlink');
    if (!tryLink(realProj, link)) { t.skip('neither a junction nor a directory symlink can be made here'); return; }
    const r = spawnHook(script, { tool_input: { file_path: path.join(link, 'README.md') }, cwd: link, session_id: 'linkproj' }, sandboxEnv(home, tmp));
    assert.equal(r.status, 0, r.stderr);
    const docs = docsRecorded(tmp, 'linkproj');
    assert.notEqual(docs, null, 'no coalledger-linkproj.docs was written: the hook recorded nothing');
    assert.equal(docs.includes('README.md'), true, `the linked project's doc was not recorded: ${JSON.stringify(docs)}`);
  });
}
