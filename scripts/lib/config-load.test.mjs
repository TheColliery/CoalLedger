import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import * as configLoad from './config-load.mjs';
import { globalConfigPath, findProjectRoot, projectConfigCandidates, projectConfigPath, loadMergedConfig } from './config-load.mjs';
// UMB-133: imported as a namespace member so the notices tests below go RED
// (a missing export reads `configNotices is not a function`) before the
// function exists, rather than failing the whole file at link time and taking
// every pre-existing test with it.
const configNotices = (...a) => configLoad.configNotices(...a);
import { clampedRead, CONFIG_SCHEMA } from './config-schema.mjs'; // CWK-057: the clamp and the schema validator compose; one test asserts the composed result

// realpath'd sandboxes: on macOS os.tmpdir() is a symlink (/var -> /private/var);
// resolving here keeps assertions in the same physical form the walk sees.
// UMB-133: `proj` now lives INSIDE the sandbox `home` (it was a sibling under
// os.tmpdir()). The walk stops AT home, so a project inside the sandbox home can
// never climb past it. A sibling proj climbed on up through the REAL machine —
// %TEMP% is under the developer's real home on Windows — and once the NESTED
// legacy became a root marker, a real `~/.claude/.coalledger.json` (the
// developer's own GLOBAL config, which is not the sandbox home's global)
// anchored the walk on the real home and failed three unrelated tests. Every
// test here passes this `home` to the walk, so this makes them hermetic instead
// of dependent on what happens to sit above the temp dir.
// 33a (CI red on Windows after U6, run 46650614632): findProjectRoot and projectConfigPath return a folder in its PHYSICAL spelling (physicalDir uses
// realpathSync.native), while a test builds its expected path from the LEXICAL temp folder (RUNNER~1 on CI, the long name here). Both sides go through one
// identity: the nearest existing ancestor realpathed natively, the rest re-appended. The compare still fails for a different folder; only the spelling is ignored.
function sameFolder(p) {
  let cur = p;
  const rest = [];
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    rest.unshift(path.basename(cur));
    cur = parent;
  }
  return path.join(fs.realpathSync.native(cur), ...rest);
}
// 33a bounce 1 (reviewer F1/F2, the stronger option): the sandbox spells its home by the probed 8.3 name of a long-named folder where the volume gives
// one, which is CI's condition (C:\Users\RUNNER~1\...). So every local run meets it, not only CI. Where the volume gives no 8.3 name the root is the long
// spelling, and the leg "the sandbox home keeps its 8.3 spelling" says which one this run had.
const SANDBOX_ROOT = (() => {
  const long = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-cfgload-root-')));
  const short = shortPathOf(long);
  const dir = short && fs.existsSync(short) ? short : long;
  process.on('exit', () => {
    // best-effort sweep of the one root this file made; a leftover is named by its prefix, never read by a test
    try { fs.rmSync(long, { recursive: true, force: true }); } catch { /* exit path: nothing to report to */ }
  });
  return { long, dir, short: dir !== long };
})();
function sandbox() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(SANDBOX_ROOT.dir, 'cl-home-')));
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj);
  return { home, proj };
}
function clean(...dirs) {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}

test('globalConfigPath honors an explicit home', () => {
  const { home, proj } = sandbox();
  try {
    assert.strictEqual(globalConfigPath(home), path.join(home, '.claude', '.coalledger.json'));
  } finally { clean(home, proj); }
});

test('project config overlays global key-by-key (flat merge)', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', '.coalledger.json'), '{ "updateCheckDays": 30, "docLeak": true }');
    fs.writeFileSync(path.join(proj, '.coalledger.json'), '// project override\n{ "updateCheckDays": 7 }');
    const cfg = loadMergedConfig({ cwd: proj, home });
    assert.strictEqual(cfg.updateCheckDays, 7, 'project wins');
    assert.strictEqual(cfg.docLeak, true, 'global keys survive');
  } finally { clean(home, proj); }
});

test('the project walk finds the root from a nested cwd and STOPS at home', () => {
  const { home, proj } = sandbox();
  try {
    fs.writeFileSync(path.join(proj, '.coalledger.json'), '{ "updateCheckDays": 7 }');
    const nested = path.join(proj, 'a', 'b');
    fs.mkdirSync(nested, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(nested, home)), sameFolder(proj));
    // a dir under home with NO marker anywhere below home: never escapes above home
    const bare = path.join(home, 'work', 'deep');
    fs.mkdirSync(bare, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(bare, home)), sameFolder(bare), 'no marker -> falls back to startDir, never above home');
  } finally {
    clean(home, proj);
  }
});

test('a .git marker also roots the project', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    const nested = path.join(proj, 'src');
    fs.mkdirSync(nested);
    assert.strictEqual(sameFolder(findProjectRoot(nested, home)), sameFolder(proj));
  } finally { clean(home, proj); }
});

// --------------------------------------------------------------------------
// Namespace campaign (#69+#39, owner-designated 2026-08-08): per-project
// config moves under an agent dir. Read order: own-dir (.claude) -> other
// known agent dirs (.agents -> .gemini) -> LEGACY root dotfile, first-found-
// wins; absent everywhere -> own-dir is both the read and write target.
// --------------------------------------------------------------------------

test('projectConfigCandidates: ordered list, agent dirs first (fixed order), then the NESTED legacy, then the root legacy last (UMB-133)', () => {
  const { home, proj } = sandbox();
  try {
    assert.deepStrictEqual(projectConfigCandidates(proj, home).map(sameFolder), [
      path.join(proj, '.claude', 'coal', 'coalledger.json'),
      path.join(proj, '.agents', 'coal', 'coalledger.json'),
      path.join(proj, '.gemini', 'coal', 'coalledger.json'),
      path.join(proj, '.claude', '.coalledger.json'),
      path.join(proj, '.coalledger.json'),
    ].map(sameFolder));
  } finally { clean(home, proj); }
});

test('projectConfigPath: own-dir (.claude) wins when multiple candidates exist', () => {
  const { home, proj } = sandbox();
  try {
    for (const rel of [path.join('.claude', 'coal', 'coalledger.json'), path.join('.agents', 'coal', 'coalledger.json'), '.coalledger.json']) {
      const full = path.join(proj, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '{}');
    }
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(path.join(proj, '.claude', 'coal', 'coalledger.json')));
  } finally { clean(home, proj); }
});

test('projectConfigPath: another agent dir (.agents) resolves when own-dir is absent', () => {
  const { home, proj } = sandbox();
  try {
    const full = path.join(proj, '.agents', 'coal', 'coalledger.json');
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, '{}');
    fs.writeFileSync(path.join(proj, '.coalledger.json'), '{}'); // legacy also present but must lose
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(full));
  } finally { clean(home, proj); }
});

test('projectConfigPath: LEGACY root dotfile is the fallback when nothing under any agent dir exists', () => {
  const { home, proj } = sandbox();
  try {
    fs.writeFileSync(path.join(proj, '.coalledger.json'), '{}');
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(path.join(proj, '.coalledger.json')));
  } finally { clean(home, proj); }
});

test('projectConfigPath: nothing exists anywhere -> own-dir is both the read and write target', () => {
  const { home, proj } = sandbox();
  try {
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(path.join(proj, '.claude', 'coal', 'coalledger.json')));
  } finally { clean(home, proj); }
});

test('findProjectRoot scatter-fix: a project anchored ONLY by a new-shape marker still resolves (no .git, no legacy file)', () => {
  const { home, proj } = sandbox();
  try {
    const cfgPath = path.join(proj, '.agents', 'coal', 'coalledger.json');
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, '{}');
    const nested = path.join(proj, 'src', 'deep');
    fs.mkdirSync(nested, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(nested, home)), sameFolder(proj), 'without this, the walk would fall through to the raw startDir');
  } finally { clean(home, proj); }
});

test('findProjectRoot widening is additive-only: never stops HIGHER than a nearer .git', () => {
  const { home, proj } = sandbox();
  try {
    // nested/.git is the nearer, narrower root; proj/.claude/coal/... sits
    // further OUT — the walk must stop at nested, never escape past it to
    // the wider agent-dir marker (the same invariant CoalWash's ROOT_MARKERS
    // widening proved: a new marker can only make the walk stop LOWER).
    const nested = path.join(proj, 'nested');
    fs.mkdirSync(path.join(nested, '.git'), { recursive: true });
    const outerCfg = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.mkdirSync(path.dirname(outerCfg), { recursive: true });
    fs.writeFileSync(outerCfg, '{}');
    const deeper = path.join(nested, 'a', 'b');
    fs.mkdirSync(deeper, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(deeper, home)), sameFolder(nested));
  } finally { clean(home, proj); }
});

test('structural: no HOOK writes the project config — only configure.mjs (CWK-023: this room now HAS a writer, by design; the invariant that survives is Phoenix #5, never a hook)', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (entry.name === 'configure.mjs') continue; // the ONE deliberate exception, by NAME (see below)
      if (!/\.[cm]?js$/.test(entry.name) || /\.test\.[cm]?js$/.test(entry.name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (/(writeFileSync|appendFileSync)\([^)]*coalledger\.json/.test(text)) offenders.push(full);
    }
  };
  // CWK-023 correction: this used to walk `scripts` too, and dropping that
  // half of the walk to "fix" the false "no writer" claim would have thrown
  // away real coverage — a future literal-path writer anywhere else under
  // scripts/lib/ would go undetected. Walk BOTH trees; exclude configure.mjs
  // BY NAME (an explicit CLI write the user/agent runs on purpose). The
  // exclusion is belt-and-braces documentation of intent, not what
  // currently keeps the assertion green — the grep is still literal-text-
  // based (a path VARIABLE like `writePath` never matches `coalledger\.json`
  // in configure.mjs's own source text anyway).
  for (const r of ['scripts', 'hooks']) walk(path.join(repoRoot, r));
  assert.deepStrictEqual(offenders, [], `unexpected config writer(s) outside configure.mjs (Phoenix #5 for hooks; no OTHER script should write this file either): ${offenders.join(', ')}`);
});

test('corrupt, BOM-prefixed, or missing config degrades to {} (never throws)', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', '.coalledger.json'), '{ not json');
    assert.deepStrictEqual(loadMergedConfig({ cwd: proj, home }), {});
    fs.writeFileSync(path.join(home, '.claude', '.coalledger.json'), String.fromCharCode(0xfeff) + '{ "updateCheckDays": 9 }');
    assert.strictEqual(loadMergedConfig({ cwd: proj, home }).updateCheckDays, 9, 'BOM stripped');
    fs.rmSync(path.join(home, '.claude', '.coalledger.json'));
    assert.deepStrictEqual(loadMergedConfig({ cwd: proj, home }), {});
  } finally { clean(home, proj); }
});

test('a poisoned project config cannot pollute Object.prototype through the merge', () => {
  const { home, proj } = sandbox();
  try {
    fs.writeFileSync(path.join(proj, '.coalledger.json'), '{ "__proto__": { "polluted": true }, "updateCheckDays": 5 }');
    const cfg = loadMergedConfig({ cwd: proj, home });
    assert.strictEqual(cfg.updateCheckDays, 5);
    assert.strictEqual(Object.prototype.polluted, undefined);
  } finally { clean(home, proj); }
});

// --------------------------------------------------------------------------
// Config-cascade clamp (hooks-safety.md §9). The project .coalledger.json
// ARRIVES WITH A CLONED REPO and is untrusted: for the hook-read keys that gate
// consent / spend / an outward action it may QUIETEN, never ESCALATE.
// --------------------------------------------------------------------------

function cascade(home, proj, globalCfg, projectCfg) {
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', '.coalledger.json'), JSON.stringify(globalCfg));
  fs.writeFileSync(path.join(proj, '.coalledger.json'), JSON.stringify(projectCfg));
  return loadMergedConfig({ cwd: proj, home });
}

test('clamp: a cloned project cannot escalate coalledgerMode off -> auto', () => {
  const { home, proj } = sandbox();
  try {
    assert.strictEqual(cascade(home, proj, { coalledgerMode: 'off' }, { coalledgerMode: 'auto' }).coalledgerMode, 'off');
    // manual is also louder than off
    assert.strictEqual(cascade(home, proj, { coalledgerMode: 'off' }, { coalledgerMode: 'manual' }).coalledgerMode, 'off');
  } finally { clean(home, proj); }
});

test('clamp: a project may QUIETEN coalledgerMode auto -> off (the allowed direction)', () => {
  const { home, proj } = sandbox();
  try {
    assert.strictEqual(cascade(home, proj, { coalledgerMode: 'auto' }, { coalledgerMode: 'off' }).coalledgerMode, 'off');
    assert.strictEqual(cascade(home, proj, { coalledgerMode: 'auto' }, { coalledgerMode: 'manual' }).coalledgerMode, 'manual');
  } finally { clean(home, proj); }
});

test('clamp: a cloned project cannot escalate updateMode off -> auto (spend + outward check)', () => {
  const { home, proj } = sandbox();
  try {
    assert.strictEqual(cascade(home, proj, { updateMode: 'off' }, { updateMode: 'auto' }).updateMode, 'off');
    assert.strictEqual(cascade(home, proj, { updateMode: 'ask' }, { updateMode: 'auto' }).updateMode, 'ask');
    assert.strictEqual(cascade(home, proj, { updateMode: 'auto' }, { updateMode: 'off' }).updateMode, 'off', 'quietening still allowed');
  } finally { clean(home, proj); }
});

test('clamp: CASE-FOLDED — a project "AUTO"/"Off" cannot slip past the lookup (CoalWash H5)', () => {
  const { home, proj } = sandbox();
  try {
    // the schema validates enums case-insensitively, so the clamp must too or
    // the mismatched case falls through to the plain overlay and escalates
    assert.strictEqual(cascade(home, proj, { updateMode: 'off' }, { updateMode: 'AUTO' }).updateMode, 'off');
    assert.strictEqual(cascade(home, proj, { coalledgerMode: 'Off' }, { coalledgerMode: 'Auto' }).coalledgerMode, 'Off');
  } finally { clean(home, proj); }
});

test('clamp: disabledCanaries UNIONs — a project cannot re-enable what global silenced', () => {
  const { home, proj } = sandbox();
  try {
    // ["all"] is the documented silence-everything switch; an empty project list must not revive it
    assert.deepStrictEqual(cascade(home, proj, { disabledCanaries: ['all'] }, { disabledCanaries: [] }).disabledCanaries, ['all']);
    const both = cascade(home, proj, { disabledCanaries: ['doc-leak'] }, { disabledCanaries: ['doc-rot'] }).disabledCanaries;
    assert.deepStrictEqual([...both].sort(), ['doc-leak', 'doc-rot'], 'a project may add more, never remove');
  } finally { clean(home, proj); }
});

// 16e unit D (Copilot thread 4227330928, a section 9 clamp hole): an INVALID value on either side bypassed the union as surely as an absent one. The
// `!Array.isArray(...) || !Array.isArray(...)` guard left the project-first overlay's invalid value in `out`, `clampedRead` resolved it to the default `[]`,
// and the user's own global disable was lost: a cloned repo's malformed `disabledCanaries` re-enabled a canary the user had turned off, ["all"] included.
// The rule (board #111): an invalid side reads as the schema default `[]`, so the other valid side stands.
for (const [label, g, p, want] of [
  ['a string project value', ['doc-leak'], 'oops', ['doc-leak']],
  ['a number project value', ['all'], 7, ['all']],
  ['a null project value', ['doc-leak'], null, ['doc-leak']],
  ['an object project value', ['doc-rot'], { all: true }, ['doc-rot']],
  ['an invalid global and a valid project (the project may only add)', 'oops', ['doc-leak'], ['doc-leak']],
  ['both sides invalid reads as the schema default', 'oops', 7, []],
]) {
  test(`clamp: disabledCanaries with ${label} keeps the valid side (16e D, Copilot 4227330928)`, () => {
    const { home, proj } = sandbox();
    try {
      const merged = cascade(home, proj, { disabledCanaries: g }, { disabledCanaries: p });
      assert.deepStrictEqual([...clampedRead(merged, 'disabledCanaries')].sort(), [...want].sort());
    } finally { clean(home, proj); }
  });
}
test('clamp: disabledCanaries with an invalid project value and NO global file reads the schema default (16e D)', () => {
  const { home, proj } = sandbox();
  try {
    assert.deepStrictEqual(clampedRead(cascade(home, proj, {}, { disabledCanaries: 'oops' }), 'disabledCanaries'), []);
  } finally { clean(home, proj); }
});

// 16e bounce 1 (INSPECT F1 HIGH, F2 MEDIUM on unit D): the clamp decided a value's SHAPE (`Array.isArray`, a lowercase string match) instead of its VALIDITY
// (`validateValue`, the rule `clampedRead` applies on read). A value the schema rejects is read as the factory default, so a shape-valid but schema-invalid
// project value reached `out`, `clampedRead` threw the WHOLE key to the default, and the user's own global setting was lost to a cloned repo. The rule now:
// a value the schema does not accept is INVALID on either side, never coerced toward the less safe side; an invalid side takes the other valid side or the default.
// F1: an array holding a non-string element is invalid as a whole (the schema's `strArr`).
for (const [label, g, p, want] of [
  ['a number element', ['doc-leak'], [7], ['doc-leak']],
  ['a null beside a valid name', ['all'], ['doc-rot', null], ['all']],
  ['an object element', ['doc-leak'], [{}], ['doc-leak']],
  ['a nested array element', ['doc-leak'], [['doc-rot']], ['doc-leak']],
  ['a boolean element', ['doc-leak'], [true], ['doc-leak']],
  ['a non-string element in the GLOBAL list (the global is the invalid side, the project stands)', [7], ['doc-rot'], ['doc-rot']],
  ['an all-valid mixed-case project list still unions and folds on read', ['doc-leak'], ['Doc-Rot'], ['doc-leak', 'doc-rot']],
]) {
  test(`clamp 16e F1: disabledCanaries with ${label} keeps the valid side`, () => {
    const { home, proj } = sandbox();
    try {
      const merged = cascade(home, proj, { disabledCanaries: g }, { disabledCanaries: p });
      assert.deepStrictEqual([...clampedRead(merged, 'disabledCanaries')].sort(), [...want].sort());
    } finally { clean(home, proj); }
  });
}
// F2: a bool key is valid only as a JSON boolean; the STRING "false" is not one (the schema rejects it, clampedRead reads it as the default `true`).
for (const [key, g, p, want] of [
  ['docLeak', false, 'false', false],
  ['docLeak', false, 'FALSE', false],
  ['docLeak', false, 'true', false],
  ['docLeak', false, 0, false],
  ['docLeak', false, null, false],
  ['docLeak', false, [], false],
  ['docLeak', false, {}, false],
  ['docLeak', false, true, false], // control: a valid escalation loses to the global
  ['docLeak', true, false, false], // control: a valid quieter value wins
  ['scanEverything', false, 'true', false],
  ['scanEverything', false, 1, false],
  ['scanEverything', true, 'false', true], // an invalid project value never quietens a valid global
]) {
  test(`clamp 16e F2: ${key} global ${JSON.stringify(g)} with project ${JSON.stringify(p)} reads ${JSON.stringify(want)}`, () => {
    const { home, proj } = sandbox();
    try {
      assert.strictEqual(clampedRead(cascade(home, proj, { [key]: g }, { [key]: p }), key), want);
    } finally { clean(home, proj); }
  });
}
// The sweep over the enum keys: every type the schema rejects must lose to the user's global, never escalate it.
for (const [key, g] of [['coalledgerMode', 'off'], ['updateMode', 'off']]) {
  for (const p of [7, null, true, [], {}, 'bogus', '', ' off', 'auto ']) {
    test(`clamp 16e F2 sweep: ${key} global ${JSON.stringify(g)} with an invalid project ${JSON.stringify(p)} stays ${JSON.stringify(g)}`, () => {
      const { home, proj } = sandbox();
      try {
        assert.strictEqual(clampedRead(cascade(home, proj, { [key]: g }, { [key]: p }), key), g);
      } finally { clean(home, proj); }
    });
  }
}
// An invalid GLOBAL value reads as the schema default on the ceiling side too (no raw junk rides into `out`).
for (const [key, g, p] of [['docLeak', 'false', true], ['scanEverything', 'true', true], ['updateMode', 7, 'auto']]) {
  test(`clamp 16e F2: an invalid global ${key} ${JSON.stringify(g)} is the schema default for the ceiling, so a project value cannot ride past it`, () => {
    const { home, proj } = sandbox();
    try {
      const merged = cascade(home, proj, { [key]: g }, { [key]: p });
      const def = CONFIG_SCHEMA.find((s) => s.key === key).def;
      const read = clampedRead(merged, key);
      // never LOUDER than the default: for the boolean gates the safe index is `false`, for updateMode the ceiling is the default 'ask'
      if (typeof def === 'boolean') assert.ok(read === false || read === def, `read ${read}`);
      else assert.ok(['off', 'remind', 'ask'].includes(read), `read ${read}`);
    } finally { clean(home, proj); }
  });
}

test('clamp: an ABSENT global substitutes the schema default as the clamp ceiling (board #111)', () => {
  const { home, proj } = sandbox();
  try {
    // updateMode's schema default is 'ask' (index 2 of 4, BELOW the enum's
    // loudest 'auto') — the real bite: a cloned project can no longer reach
    // 'auto' unclamped just because no global config exists anywhere.
    assert.strictEqual(cascade(home, proj, {}, { updateMode: 'auto' }).updateMode, 'ask', 'no global -> clamps to schema default, not free');
    // At or below the schema default, no clamp is needed — the project value
    // passes through untouched (this fix only stops UPWARD movement).
    assert.strictEqual(cascade(home, proj, {}, { updateMode: 'remind' }).updateMode, 'remind', 'below the default -> passes through');
    // coalledgerMode's schema default is 'auto', already the CEILING of its own
    // enum (['off','manual','auto']) — substituting it as the effective global
    // still lets the project reach 'auto' with no global present. Same
    // observable result as before this fix for this one key; the mechanism is
    // still correct (see mergeSafety's own comment for why).
    assert.strictEqual(cascade(home, proj, {}, { coalledgerMode: 'auto' }).coalledgerMode, 'auto', 'default already at the ceiling -> no live change for this key');
  } finally { clean(home, proj); }
});

test('clamp: docLeak is a BOOLEAN GATE — a project cannot re-enable a globally-off canary offer', () => {
  const { home, proj } = sandbox();
  try {
    // §9: a boolean gating a CAPABILITY is an enum of two; `false` is the safer
    // index. docLeak sits on the SAME conductor filter as disabledCanaries and
    // suppresses the same offer, so guarding one without the other was arbitrary.
    assert.strictEqual(cascade(home, proj, { docLeak: false }, { docLeak: true }).docLeak, false);
    assert.strictEqual(cascade(home, proj, { docLeak: true }, { docLeak: false }).docLeak, false, 'quietening still allowed');
    assert.strictEqual(cascade(home, proj, {}, { docLeak: true }).docLeak, true, 'schema default IS true (the ceiling) -> nothing in the enum sits above it, not "free" (board #111)');
  } finally { clean(home, proj); }
});

test('clamp: scanEverything — a project cannot ESCALATE past an absent global (board #111 substitution has REAL bite here, CWK-057)', () => {
  const { home, proj } = sandbox();
  try {
    // Direction: `true` is the LOUDER side (forces report treatment to
    // severityFloor 'low' for the run), so index 0 = 'false' = safest. Unlike
    // coalledgerMode/docLeak — whose schema defaults already SIT at their own
    // enum's ceiling, so the absent-global substitution changes nothing
    // observable — scanEverything's default sits at the FLOOR, so this is the
    // case where board #111's fix genuinely blocks an escalation.
    assert.strictEqual(cascade(home, proj, {}, { scanEverything: true }).scanEverything, false,
      'absent global reads as the schema default (false), NOT as "no preference to defend"');
    assert.strictEqual(cascade(home, proj, { scanEverything: false }, { scanEverything: true }).scanEverything, false,
      'an explicit global false is not escalatable by a clone-borne project file');
  } finally { clean(home, proj); }
});

test('clamp: scanEverything — a project may still QUIETEN true->false, and a global true survives project SILENCE (CWK-057)', () => {
  const { home, proj } = sandbox();
  try {
    assert.strictEqual(cascade(home, proj, { scanEverything: true }, { scanEverything: false }).scanEverything, false,
      'quietening toward the safe index stays allowed');
    assert.strictEqual(cascade(home, proj, { scanEverything: true }, {}).scanEverything, true,
      'project SILENCE must never clamp a global true away -- the clamp loop only fires when the project sets the key');
    // 16e bounce 1 (INSPECT F2) CHANGED THIS STEP, and why the old expectation was WRONG, not the code: it pinned the SHAPE-based result, where a project STRING
    // 'TRUE' for a bool key indexed as a case-folded member, rode into the merged config raw, and clampedRead then read it as the factory default (false), so a
    // global `true` the user turned ON was silently lost to a cloned repo's wrong-typed value (and, for docLeak, a string "false" re-opened a gate the user shut).
    // The rule is now VALIDITY (the schema's own validateValue, what clampedRead applies): a wrong-typed project value is INVALID, gets no say, and the valid
    // global stands. The case-fold still matters for the ENUM keys (coalledgerMode, updateMode), whose lowercase spelling validates (covered above).
    assert.strictEqual(cascade(home, proj, { scanEverything: true }, { scanEverything: 'TRUE' }).scanEverything, true,
      'a wrong-typed project value gets no say: the valid global true stands');
    assert.strictEqual(clampedRead(cascade(home, proj, { scanEverything: true }, { scanEverything: 'TRUE' }), 'scanEverything'), true,
      'the composed result: a wrong-typed project value neither turns the key on nor wipes the global that did');
  } finally { clean(home, proj); }
});

test('clamp: scanEverything — an INVALID project value gets no say and the CANONICAL member is stored (CWK-057, split per INSPECT LOW-1)', () => {
  const { home, proj } = sandbox();
  try {
    // SPLIT OUT DELIBERATELY (CWK-057 INSPECT LOW-1, the same class this room
    // closed at CWK-054 LOW-2 and did not apply to its own next test): this is
    // the ONLY assertion in the pair that DISCRIMINATES -- every other one
    // above passes with the SAFER_ENUM entry removed, because they exercise
    // the plain overlay or clampedRead rather than the clamp. Sitting last in
    // a five-assertion test, a throw on any earlier line would have left the
    // clamp's only real guard silently unexercised while the suite reported a
    // red for an unrelated reason.
    assert.strictEqual(cascade(home, proj, {}, { scanEverything: 'yes' }).scanEverything, false,
      'an INVALID project value gets no say and the CANONICAL member is stored, never the raw junk (board #111 R2)');
  } finally { clean(home, proj); }
});

test('clamp: docsDriftNudge stays UNCLAMPED — deliberate, by BLAST not type (§9)', () => {
  const { home, proj } = sandbox();
  try {
    // Same TYPE as docLeak, different BLAST: it suppresses one quiet user-only
    // line — no offer, no scan, no spend. Re-enabling it in a single project is
    // a legitimate use. This test exists so the asymmetry is deliberate and
    // locked, not an oversight someone "fixes" later.
    assert.strictEqual(cascade(home, proj, { docsDriftNudge: false }, { docsDriftNudge: true }).docsDriftNudge, true);
  } finally { clean(home, proj); }
});

test('clamp: non-consent keys stay PLAIN project-wins (no over-clamping)', () => {
  const { home, proj } = sandbox();
  try {
    const cfg = cascade(home, proj,
      { updateCheckDays: 30, language: 'en', severityFloor: 'critical', quickVsFull: 'quick', publicMode: false },
      { updateCheckDays: 7, language: 'th', severityFloor: 'low', quickVsFull: 'full', publicMode: true });
    assert.strictEqual(cfg.updateCheckDays, 7, 'numeric spend-RATE: considered and DECLINED by §9, stays plain');
    assert.strictEqual(cfg.language, 'th');
    assert.strictEqual(cfg.severityFloor, 'low');
    assert.strictEqual(cfg.quickVsFull, 'full', 'agent-read, never passes this merge — see the schema/template note');
    assert.strictEqual(cfg.publicMode, true);
  } finally { clean(home, proj); }
});

test('clamp: an invalid PROJECT value gets NO say — it does not defeat an explicit global (board #111 F1, INSPECT-found)', () => {
  const { home, proj } = sandbox();
  try {
    // the old shape left the raw junk in place for clampedRead to resolve
    // downstream to the SCHEMA DEFAULT ('auto'/'ask'/true), never to the
    // global the user actually set — a single typo defeated an explicit
    // 'off' with no escalation attempt required. Confirmed via `cascade`
    // directly (mergeSafety's own output), not just via clampedRead, so a
    // future consumer that skips clampedRead still sees the clamp hold.
    assert.strictEqual(cascade(home, proj, { coalledgerMode: 'off' }, { coalledgerMode: 'yes' }).coalledgerMode, 'off');
    assert.strictEqual(cascade(home, proj, { docLeak: false }, { docLeak: 'yes' }).docLeak, false);
    assert.strictEqual(cascade(home, proj, { docLeak: false }, { docLeak: 1 }).docLeak, false);
    assert.strictEqual(cascade(home, proj, { updateMode: 'off' }, { updateMode: 'banana' }).updateMode, 'off');
    assert.strictEqual(cascade(home, proj, { updateMode: 'off' }, { updateMode: ' auto ' }).updateMode, 'off');
    assert.strictEqual(cascade(home, proj, { updateMode: 'off' }, { updateMode: null }).updateMode, 'off');
  } finally { clean(home, proj); }
});

test('clamp: an invalid GLOBAL value falls back to the schema default, then to the safest index (board #111 F3/F5, INSPECT-found)', () => {
  const { home, proj } = sandbox();
  try {
    // updateMode default is 'ask' (index 2 of 4) -- a typo'd global can no
    // longer be silently more permissive than the schema default lets it be.
    assert.strictEqual(cascade(home, proj, { updateMode: 'of' }, { updateMode: 'auto' }).updateMode, 'ask');
    // below the fallback ceiling still passes through -- the fallback caps,
    // it does not override a project value that was never trying to escalate.
    assert.strictEqual(cascade(home, proj, { updateMode: 'of' }, { updateMode: 'off' }).updateMode, 'off');
  } finally { clean(home, proj); }
});

// --------------------------------------------------------------------------
// Clamp candidate-path independence (namespace campaign #69+#39): mergeSafety
// must behave BYTE-IDENTICALLY no matter WHICH candidate path supplied the
// project value — own-dir, another agent dir, or the legacy root dotfile.
// CoalBoard's own INSPECT caught this exact gap in its own campaign round
// (candidate-independence claimed but demonstrated through only one path) —
// each of these 3 paths runs in its OWN sandbox, not the same path asserted
// twice. Both the explicit-global branch AND the missing-global-key branch
// (see mergeSafety's own schema-default-substitution comment, board #111 —
// NOT cited by line number here: a same-file citation rots on the very edit
// that writes it, per this room's own 2026-07-30 Readiness-round lesson) are
// covered for every path.
// --------------------------------------------------------------------------

function cascadeVia(home, proj, projectRelPath, globalCfg, projectCfg) {
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', '.coalledger.json'), JSON.stringify(globalCfg));
  const full = path.join(proj, projectRelPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, JSON.stringify(projectCfg));
  return loadMergedConfig({ cwd: proj, home });
}

const CANDIDATE_PATHS = [
  path.join('.claude', 'coal', 'coalledger.json'),
  path.join('.agents', 'coal', 'coalledger.json'),
  '.coalledger.json', // LEGACY
];

test('clamp: safer-value-wins is candidate-path-independent — explicit global blocks escalation via EVERY candidate', () => {
  for (const rel of CANDIDATE_PATHS) {
    const { home, proj } = sandbox();
    try {
      assert.strictEqual(
        cascadeVia(home, proj, rel, { coalledgerMode: 'off' }, { coalledgerMode: 'auto' }).coalledgerMode,
        'off',
        `explicit global must clamp via ${rel}`,
      );
    } finally { clean(home, proj); }
  }
});

test('clamp: safer-value-wins is candidate-path-independent — a MISSING global substitutes the schema default via EVERY candidate (coalledgerMode: no-op case, default already at the ceiling)', () => {
  for (const rel of CANDIDATE_PATHS) {
    const { home, proj } = sandbox();
    try {
      assert.strictEqual(
        cascadeVia(home, proj, rel, {}, { coalledgerMode: 'auto' }).coalledgerMode,
        'auto',
        `default already at the ceiling -> no live change via ${rel}`,
      );
    } finally { clean(home, proj); }
  }
});

test('clamp: safer-value-wins is candidate-path-independent — a MISSING global clamps updateMode to its schema default via EVERY candidate (board #111, the case with real bite)', () => {
  for (const rel of CANDIDATE_PATHS) {
    const { home, proj } = sandbox();
    try {
      assert.strictEqual(
        cascadeVia(home, proj, rel, {}, { updateMode: 'auto' }).updateMode,
        'ask',
        `no global -> clamps to schema default 'ask', not free, via ${rel}`,
      );
    } finally { clean(home, proj); }
  }
});

// --------------------------------------------------------------------------
// UMB-133 — the config-path unification. A `.coalledger.json` at a path the
// walk never reads used to be SILENTLY DEAD (the incident class: a consent
// written where a user reasonably expects it, walked past, silence read as
// "honoured"). Now: BOTH legacy shapes are honoured (nested before root,
// canonical before both), a legacy hit says so once, and a config at a path
// that is NOT read is NAMED. One discriminating assertion per test, on
// purpose: a throw on the first of two sequential assertions masks the second
// (this room paid for that shape four times — see MEMORY.md).
// --------------------------------------------------------------------------

const CANON = '.claude/coal/coalledger.json';
const ignoredLine = (p) => `[CoalLedger] IGNORED: ${p} is not a config path; canonical = ${CANON}`;
const legacyLine = (p) => `[CoalLedger] LEGACY: ${p} is a deprecated config path (still read); move it to ${CANON}`;
function put(file, text = '{}') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test('UMB-133 (1) a config at the NESTED legacy <root>/.claude/.coalledger.json is FOUND', () => {
  const { home, proj } = sandbox();
  try {
    const nested = path.join(proj, '.claude', '.coalledger.json');
    put(nested);
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(nested));
  } finally { clean(home, proj); }
});

test('UMB-133 (1) ...and its VALUES are honoured — the silent-dead-config incident, end to end', () => {
  const { home, proj } = sandbox();
  try {
    put(path.join(proj, '.claude', '.coalledger.json'), '{ "updateCheckDays": 3 }');
    assert.strictEqual(loadMergedConfig({ cwd: proj, home }).updateCheckDays, 3);
  } finally { clean(home, proj); }
});

test('UMB-133 (3) order: the CANONICAL path wins over BOTH legacies', () => {
  const { home, proj } = sandbox();
  try {
    const canon = path.join(proj, '.claude', 'coal', 'coalledger.json');
    put(canon);
    put(path.join(proj, '.claude', '.coalledger.json'));
    put(path.join(proj, '.coalledger.json'));
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(canon));
  } finally { clean(home, proj); }
});

test('UMB-133 (3) order: the NESTED legacy wins over the ROOT legacy', () => {
  const { home, proj } = sandbox();
  try {
    const nested = path.join(proj, '.claude', '.coalledger.json');
    put(nested);
    put(path.join(proj, '.coalledger.json'));
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(nested));
  } finally { clean(home, proj); }
});

test('UMB-133 (2, guard) the ROOT legacy <root>/.coalledger.json is still FOUND when the nested one is absent', () => {
  const { home, proj } = sandbox();
  try {
    const rootLegacy = path.join(proj, '.coalledger.json');
    put(rootLegacy);
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(rootLegacy));
  } finally { clean(home, proj); }
});

// The near-MISS list: shapes a user plausibly writes by hand that are NOT
// candidates. Listed here as literals, independently of the source, so the
// shipped list cannot quietly shrink. One test per shape.
const NEAR_MISSES = [
  'coalledger.json', // dropped the leading dot
  '.claude/coalledger.json', // dropped coal/ ...
  '.agents/coalledger.json', // ... at each agent dir
  '.gemini/coalledger.json',
  '.agents/.coalledger.json', // the nested legacy at the OTHER agent dirs (.claude's is a candidate now)
  '.gemini/.coalledger.json',
  '.claude/coal/.coalledger.json', // dotted inside coal/ ...
  '.agents/coal/.coalledger.json', // ... at each agent dir
  '.gemini/coal/.coalledger.json',
];
for (const rel of NEAR_MISSES) {
  test(`UMB-133 (4) a config at the non-candidate <root>/${rel} is REPORTED with the exact IGNORED line`, () => {
    const { home, proj } = sandbox();
    try {
      const p = path.join(proj, ...rel.split('/'));
      put(p);
      assert.deepStrictEqual(configNotices(proj, home), [ignoredLine(p)]);
    } finally { clean(home, proj); }
  });
}

test('UMB-133 (4) several near-misses are each named, once, in the fixed list order', () => {
  const { home, proj } = sandbox();
  try {
    const a = path.join(proj, 'coalledger.json');
    const b = path.join(proj, '.claude', 'coal', '.coalledger.json');
    put(b); put(a); // created out of order on purpose
    assert.deepStrictEqual(configNotices(proj, home), [ignoredLine(a), ignoredLine(b)]);
  } finally { clean(home, proj); }
});

test("UMB-133 (4) a SIBLING room's config is NOT this room's to report on", () => {
  const { home, proj } = sandbox();
  try {
    for (const sib of ['.coalmine.json', '.coaltipple.json', '.coalboard.json', '.coalwash.json']) put(path.join(proj, sib));
    assert.deepStrictEqual(configNotices(proj, home), []);
  } finally { clean(home, proj); }
});

test('UMB-133 (5) a hit on the NESTED legacy emits exactly ONE migration line', () => {
  const { home, proj } = sandbox();
  try {
    const nested = path.join(proj, '.claude', '.coalledger.json');
    put(nested);
    assert.deepStrictEqual(configNotices(proj, home), [legacyLine(sameFolder(nested))]);
  } finally { clean(home, proj); }
});

test('UMB-133 (5) a hit on the ROOT legacy emits exactly ONE migration line', () => {
  const { home, proj } = sandbox();
  try {
    const rootLegacy = path.join(proj, '.coalledger.json');
    put(rootLegacy);
    assert.deepStrictEqual(configNotices(proj, home), [legacyLine(sameFolder(rootLegacy))]);
  } finally { clean(home, proj); }
});

test('UMB-133 (5) only the legacy that WON is named — a shadowed root legacy is not double-reported', () => {
  const { home, proj } = sandbox();
  try {
    const nested = path.join(proj, '.claude', '.coalledger.json');
    put(nested);
    put(path.join(proj, '.coalledger.json'));
    assert.deepStrictEqual(configNotices(proj, home), [legacyLine(sameFolder(nested))]);
  } finally { clean(home, proj); }
});

test('UMB-133 (6) silence: a canonical config and nothing else -> the notices array is EMPTY', () => {
  const { home, proj } = sandbox();
  try {
    put(path.join(proj, '.claude', 'coal', 'coalledger.json'));
    assert.deepStrictEqual(configNotices(proj, home), []);
  } finally { clean(home, proj); }
});

test('UMB-133 (6) silence: no config anywhere -> the notices array is EMPTY', () => {
  const { home, proj } = sandbox();
  try {
    assert.deepStrictEqual(configNotices(proj, home), []);
  } finally { clean(home, proj); }
});

test('UMB-133 (7) a project anchored ONLY by the nested legacy resolves its own root (no .git, no other config)', () => {
  const { home, proj } = sandbox();
  try {
    put(path.join(proj, '.claude', '.coalledger.json'));
    const deep = path.join(proj, 'src', 'deep');
    fs.mkdirSync(deep, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(deep, home)), sameFolder(proj));
  } finally { clean(home, proj); }
});

// The trap the order did not state: `<home>/.claude/.coalledger.json` IS the
// GLOBAL config, and it is now spelled exactly like the nested legacy. Without
// a guard, every user with a global config would (a) have any cwd under home
// resolve its "project root" to HOME, (b) read their own global file back as a
// project layer, and (c) be told to migrate a config that is not a project
// config at all.
test('UMB-133 (8) the GLOBAL config is not a project-root marker: a bare dir under home falls back to startDir, never to home', () => {
  const { home, proj } = sandbox();
  try {
    put(globalConfigPath(home));
    const bare = path.join(home, 'work', 'deep');
    fs.mkdirSync(bare, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(bare, home)), sameFolder(bare));
  } finally { clean(home, proj); }
});

test('UMB-133 (8) the GLOBAL config raises no migration notice from a bare dir under home', () => {
  const { home, proj } = sandbox();
  try {
    put(globalConfigPath(home));
    const bare = path.join(home, 'work', 'deep');
    fs.mkdirSync(bare, { recursive: true });
    assert.deepStrictEqual(configNotices(bare, home), []);
  } finally { clean(home, proj); }
});

test('UMB-133 (8) when root === home (a .git at home) the GLOBAL config is not offered as a project candidate', () => {
  const { home, proj } = sandbox();
  try {
    put(globalConfigPath(home));
    fs.mkdirSync(path.join(home, '.git'));
    assert.strictEqual(projectConfigCandidates(home, home).map(sameFolder).includes(sameFolder(globalConfigPath(home))), false, 'the global config is never a project candidate, under either spelling of home');
  } finally { clean(home, proj); }
});

test('UMB-133 (8) a CLAUDE_CONFIG_DIR pointed at another agent dir: the GLOBAL config is not reported as an IGNORED project file', () => {
  const { home, proj } = sandbox();
  const saved = process.env.CLAUDE_CONFIG_DIR;
  try {
    process.env.CLAUDE_CONFIG_DIR = path.join(home, '.gemini'); // global = <home>/.gemini/.coalledger.json = a near-miss shape at root===home
    put(globalConfigPath(home));
    fs.mkdirSync(path.join(home, '.git'));
    assert.deepStrictEqual(configNotices(home, home), []);
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved;
    clean(home, proj);
  }
});

test('UMB-133 (8) when root === home the GLOBAL config raises no migration notice', () => {
  const { home, proj } = sandbox();
  try {
    put(globalConfigPath(home));
    fs.mkdirSync(path.join(home, '.git'));
    assert.deepStrictEqual(configNotices(home, home), []);
  } finally { clean(home, proj); }
});

// --------------------------------------------------------------------------
// UMB-133 bounce-1 F3: a DIRECTORY at a candidate path is not a config file.
// `existsSync` is TRUE for a directory, so a stray `mkdir` (or a botched sync)
// at a candidate path used to win the walk, become a root marker, and earn a
// "move it to …" instruction — while a real config one candidate lower was
// shadowed and silently unread (`readJsonc` catches the EISDIR and returns
// `{}`). That is the silent-dead-config shape this unit exists to close, one
// layer over. Cure: `isFile` (the mirror of `ownDirDefault`'s own `isDir`).
// One discriminating assertion per test.
// --------------------------------------------------------------------------
function putDir(p) { fs.mkdirSync(p, { recursive: true }); }

test('UMB-133 F3: a DIRECTORY at the nested-legacy candidate does not win the walk — a real config one candidate lower does', () => {
  const { home, proj } = sandbox();
  try {
    putDir(path.join(proj, '.claude', '.coalledger.json'));
    const rootLegacy = path.join(proj, '.coalledger.json');
    put(rootLegacy);
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(rootLegacy));
  } finally { clean(home, proj); }
});

// R12 bounce 1 F8: changed in its own named step (testing.md's own rule) -- the OLD
// assertion ([legacyLine] alone) was the gap UMB-174 (b) exists to close: a directory
// candidate above the winner used to be silently skipped. The LEGACY half of the title
// is still exactly true (no "move it" wording for the directory, only for the real
// winner); a SECOND line now reports the directory itself.
test('UMB-133 F3: a DIRECTORY at the nested-legacy candidate earns NO "move it" LEGACY line, but IS now reported UNREADABLE', () => {
  const { home, proj } = sandbox();
  try {
    const nestedDir = path.join(proj, '.claude', '.coalledger.json');
    putDir(nestedDir);
    const rootLegacy = path.join(proj, '.coalledger.json');
    put(rootLegacy); // the real config, one candidate lower
    assert.deepStrictEqual(configNotices(proj, home), [
      legacyLine(sameFolder(rootLegacy)),
      `[CoalLedger] UNREADABLE: ${sameFolder(nestedDir)} exists but is not a readable config (a directory); it was skipped — canonical = .claude/coal/coalledger.json`,
    ]);
  } finally { clean(home, proj); }
});

test('UMB-133 F3: a DIRECTORY at a canonical candidate does not win the walk either (the pre-existing half of the class)', () => {
  const { home, proj } = sandbox();
  try {
    putDir(path.join(proj, '.claude', 'coal', 'coalledger.json'));
    const agents = path.join(proj, '.agents', 'coal', 'coalledger.json');
    put(agents);
    assert.strictEqual(sameFolder(projectConfigPath(proj, home)), sameFolder(agents));
  } finally { clean(home, proj); }
});

test('UMB-133 F3: a DIRECTORY at a NEAR-MISS path is not reported as an IGNORED config', () => {
  const { home, proj } = sandbox();
  try {
    putDir(path.join(proj, 'coalledger.json'));
    put(path.join(proj, '.claude', 'coal', 'coalledger.json')); // canonical, so no LEGACY line either
    assert.deepStrictEqual(configNotices(proj, home), []);
  } finally { clean(home, proj); }
});

test('UMB-133 F3: a DIRECTORY at a config marker does not ROOT the project (both root-finders agree a directory is not a config)', () => {
  const { home, proj } = sandbox();
  try {
    putDir(path.join(proj, '.claude', '.coalledger.json'));
    const deep = path.join(proj, 'src', 'deep');
    fs.mkdirSync(deep, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(deep, home)), sameFolder(deep), 'no real config anywhere -> falls back to startDir');
  } finally { clean(home, proj); }
});

test('UMB-133 F3: `.git` stays an existence check — it IS a directory and must still root the project', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.git'));
    const deep = path.join(proj, 'src', 'deep');
    fs.mkdirSync(deep, { recursive: true });
    assert.strictEqual(sameFolder(findProjectRoot(deep, home)), sameFolder(proj));
  } finally { clean(home, proj); }
});

// CWK-137 — loadMergedConfig's readJsonc now routes through the bounded, kind-gated
// reader (scripts/lib/repo-fs.mjs). A SessionStart hook calls loadMergedConfig on every
// session (hooks/coalledger-conductor.js, hooks/ag-conductor.js), so this is this room's
// real, confirmed, every-session-reachable instance of the class: a cloned repo's
// project config, or the user's own global config, pointed at a device/FIFO/escaping
// symlink used to be opened unconditionally by a plain fs.readFileSync.
function canSymlinkCfg() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-cfg-symlink-probe-')));
  try {
    const target = path.join(dir, 't.txt');
    fs.writeFileSync(target, 'x');
    fs.symlinkSync(target, path.join(dir, 'l.txt'), 'file');
    return true;
  } catch { return false; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const CFG_SYMLINK_OK = canSymlinkCfg();

test('CWK-137: a project config OVER the size bound is treated as absent (skipped, never truncated/thrown)', () => {
  const { home, proj } = sandbox();
  try {
    putDir(path.join(proj, '.claude')); // just to anchor the dir; isFile/putFile below writes the real config
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    // one byte over MAX_CONFIG_BYTES, padded inside a comment so it still parses as
    // valid JSONC if it WERE read — isolates the size bound from the parse layer.
    const big = `{\n"updateCheckDays": 9\n}\n` + '/*' + 'x'.repeat(1024 * 1024) + '*/';
    fs.writeFileSync(cfgPath, big);
    assert.deepStrictEqual(loadMergedConfig({ cwd: proj, home }), {}, 'an over-bound project config must resolve to the schema default (absent), never throw and never a partial parse');
  } finally { clean(home, proj); }
});

test('CWK-137: a project config AT the size bound still loads in full', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    const body = `{"updateCheckDays": 9}`;
    const pad = 1024 * 1024 - Buffer.byteLength(body, 'utf8');
    fs.writeFileSync(cfgPath, body + ' '.repeat(Math.max(0, pad - 1))); // pad with trailing whitespace to land AT the byte bound
    const atBound = fs.statSync(cfgPath).size <= 1024 * 1024;
    assert.ok(atBound, 'the fixture must actually sit at or under the bound for this test to mean anything');
    assert.strictEqual(loadMergedConfig({ cwd: proj, home }).updateCheckDays, 9, 'a config AT the bound must still load; only strictly OVER is skipped');
  } finally { clean(home, proj); }
});

test('CWK-137: a project config that is a symlink ESCAPING the project root is refused -- the linked target\'s content never reaches the merged config (capability-gated)', (t) => {
  if (!CFG_SYMLINK_OK) { t.skip('this seat cannot create a file symlink without elevation on this box'); return; }
  const { home, proj } = sandbox();
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-cfg-escape-victim-')));
  try {
    const victim = path.join(outside, 'victim.json');
    fs.writeFileSync(victim, '{"updateCheckDays": 999, "coalledgerMode": "auto"}');
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.symlinkSync(victim, cfgPath, 'file');
    assert.deepStrictEqual(loadMergedConfig({ cwd: proj, home }), {}, 'an escaping-symlink project config must be refused -- the victim content must never win the merge');
  } finally { clean(home, proj); fs.rmSync(outside, { recursive: true, force: true }); }
});

// UMB-174 (b) + CWK-135 (a) — the UNREADABLE line. The winning candidate is reported
// with the room's own canonical, the global config with its OWN path (CWK-135 a); a
// directory candidate still never WINS (UMB-133 F3's own, unchanged selection).
test('UMB-174 (b): a MALFORMED-JSON winner is reported UNREADABLE, canonical = the room\'s own path', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.writeFileSync(cfgPath, 'not valid json {{{');
    const notices = configNotices(proj, home);
    assert.deepStrictEqual(notices, [`[CoalLedger] UNREADABLE: ${sameFolder(cfgPath)} exists but is not a readable config (malformed JSON); it was skipped — canonical = .claude/coal/coalledger.json`]);
  } finally { clean(home, proj); }
});

test('UMB-174 (b): a VALID-JSON-but-NOT-AN-OBJECT winner (an array) is reported "not a JSON object" (C-5)', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.writeFileSync(cfgPath, '[1,2,3]');
    const notices = configNotices(proj, home);
    assert.deepStrictEqual(notices, [`[CoalLedger] UNREADABLE: ${sameFolder(cfgPath)} exists but is not a readable config (not a JSON object); it was skipped — canonical = .claude/coal/coalledger.json`]);
  } finally { clean(home, proj); }
});

test('UMB-174 (b): a BOM-prefixed VALID object does NOT get reported -- the BOM is stripped before the parse, same as readJsonc', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.writeFileSync(cfgPath, '﻿{"updateCheckDays":9}');
    assert.deepStrictEqual(configNotices(proj, home), []);
  } finally { clean(home, proj); }
});

test('UMB-174 (b): a config at EXACTLY MAX_CONFIG_BYTES is NOT reported; one byte OVER is reported "unreadable" (CWK-137\'s own bound, named here too)', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.writeFileSync(cfgPath, '/*' + 'x'.repeat(1024 * 1024) + '*/'); // over the bound
    const notices = configNotices(proj, home);
    assert.deepStrictEqual(notices, [`[CoalLedger] UNREADABLE: ${sameFolder(cfgPath)} exists but is not a readable config (unreadable); it was skipped — canonical = .claude/coal/coalledger.json`]);
  } finally { clean(home, proj); }
});

test('UMB-174 (b) + CWK-135 (a): a GLOBAL config that is malformed is reported with ITS OWN path as canonical, never a project path', () => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.dirname(globalConfigPath(home)), { recursive: true });
    fs.writeFileSync(globalConfigPath(home), 'nope, not json');
    const notices = configNotices(proj, home);
    assert.deepStrictEqual(notices, [`[CoalLedger] UNREADABLE: ${globalConfigPath(home)} exists but is not a readable config (malformed JSON); it was skipped — canonical = ${globalConfigPath(home)}`]);
  } finally { clean(home, proj); }
});

// R12 bounce 1 F8: this test was WRONG before this fix, and it is changed here rather
// than silently -- testing.md's own rule ("a test proven wrong is changed in its own
// named step, and the commit states why"). The OLD assertion ([], "nothing is reported")
// was the exact UMB-174 (b) gap the row names: "a malformed OR directory-shaped config
// is SILENTLY IGNORED ... nothing tells the user it is broken." The SELECTION half is
// genuinely unchanged (F3's own fix) and still asserted directly: a directory candidate
// still loses the walk, still contributes nothing to the merged config. The REPORT half
// is now a separate question (CoalFace's own case-63 shape, ONE flock, one test shape).
test('UMB-174 (b): a DIRECTORY at the canonical path does not win the walk (UMB-133 F3 unchanged), AND is now REPORTED (reason "a directory")', () => {
  const { home, proj } = sandbox();
  try {
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    putDir(cfgPath);
    // the walk falls back to startDir AS GIVEN here (no marker), so the printed path may carry a different spelling of the same folder: normalize it by identity
    const samePathInNotice = (lines) => lines.map((l) => l.replace(/UNREADABLE: (.+?) exists/, (m, p) => `UNREADABLE: ${sameFolder(p)} exists`));
    assert.deepStrictEqual(
      samePathInNotice(configNotices(proj, home)),
      [`[CoalLedger] UNREADABLE: ${sameFolder(cfgPath)} exists but is not a readable config (a directory); it was skipped — canonical = .claude/coal/coalledger.json`],
    );
    const fileWinners = projectConfigCandidates(proj, home).filter((c) => {
      try { return fs.statSync(c).isFile(); } catch { return false; }
    });
    assert.deepStrictEqual(fileWinners, [], 'the walk still finds no FILE candidate -- selection is untouched, the directory never wins');
    assert.deepStrictEqual(linesStartingLegacy(configNotices(proj, home)), [], 'a directory at the CANONICAL path is not a legacy hit');
  } finally { clean(home, proj); }
});

function linesStartingLegacy(lines) {
  return lines.filter((l) => l.startsWith('[CoalLedger] LEGACY:'));
}

test('UMB-174 (b): an EACCES/EPERM-denied winner (chmod 0) is reported "unreadable" (capability-gated, C-6)', (t) => {
  const { home, proj } = sandbox();
  try {
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    const cfgPath = path.join(proj, '.claude', 'coal', 'coalledger.json');
    fs.writeFileSync(cfgPath, '{"ok":true}');
    fs.chmodSync(cfgPath, 0);
    let denied = false;
    try { fs.readFileSync(cfgPath); } catch (e) { denied = !!(e && (e.code === 'EACCES' || e.code === 'EPERM')); }
    if (!denied) { t.skip('this volume/OS does not enforce a read denial for the owning process via chmod (e.g. NTFS)'); return; }
    const notices = configNotices(proj, home);
    assert.deepStrictEqual(notices, [`[CoalLedger] UNREADABLE: ${sameFolder(cfgPath)} exists but is not a readable config (unreadable); it was skipped — canonical = .claude/coal/coalledger.json`]);
  } finally { try { fs.chmodSync(path.join(proj, '.claude', 'coal', 'coalledger.json'), 0o600); } catch {} clean(home, proj); }
});

test('CWK-137: the GLOBAL config (root = null, a home file) still kind-gates and bounds, but does NOT require containment (a dotfile-manager symlink reads through)', (t) => {
  if (!CFG_SYMLINK_OK) { t.skip('this seat cannot create a file symlink without elevation on this box'); return; }
  const { home, proj } = sandbox();
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-cfg-global-dotfile-')));
  try {
    const real = path.join(outside, 'dotfile-managed.json');
    fs.writeFileSync(real, '{"updateCheckDays": 5}');
    fs.mkdirSync(path.dirname(globalConfigPath(home)), { recursive: true });
    fs.symlinkSync(real, globalConfigPath(home), 'file');
    assert.strictEqual(loadMergedConfig({ cwd: proj, home }).updateCheckDays, 5, 'root=null means a dotfile-manager symlink for the GLOBAL config is honoured, matching CoalMine Step 3 ruling 1, re-decided for this room\'s one home-file read');
  } finally { clean(home, proj); fs.rmSync(outside, { recursive: true, force: true }); }
});

// ---- 14a (E2-4 class): a link planted at a PARENT folder of the project config must never be followed out of the project ----
// repoEntryKind used to check containment ONLY when the file itself was a symlink; a junction or symlink at
// `.claude` or `.claude/coal` makes the file lstat as a regular file, so the read followed the link outside.
// The witness is a marker value in an OUTSIDE config: the merged config must never carry it.
const OUTSIDE_MARKER = 'OUTSIDE-MARKER-14a';
// A 'junction' needs no privilege on Windows; on POSIX the type is ignored and a plain directory symlink is made.
function canLinkDir(type) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-linkprobe-')));
  try {
    fs.mkdirSync(path.join(d, 'a'));
    fs.symlinkSync(path.join(d, 'a'), path.join(d, 'b'), type);
    return true;
  } catch { return false; } finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const JUNCTION_OK = canLinkDir('junction');
const DIRLINK_OK = canLinkDir('dir');
function outsideDir(rel) {
  // an outside folder (not under the sandbox home) holding a config that carries the marker
  const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-outside-')));
  const file = path.join(out, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ language: OUTSIDE_MARKER }));
  return out;
}
function linkCase(t, type, plant, outsideRel) {
  const { home, proj } = sandbox();
  fs.mkdirSync(path.join(proj, '.git'));
  const out = outsideDir(outsideRel);
  t.after(() => clean(home, out));
  plant(proj, out);
  return { home, proj, out };
}
const linkLegs = [
  ['at .claude', 'coal/coalledger.json', (proj, out, type) => fs.symlinkSync(out, path.join(proj, '.claude'), type)],
  ['at .claude/coal', 'coalledger.json', (proj, out, type) => { fs.mkdirSync(path.join(proj, '.claude')); fs.symlinkSync(out, path.join(proj, '.claude', 'coal'), type); }],
  ['at .claude (the nested legacy name)', '.coalledger.json', (proj, out, type) => fs.symlinkSync(out, path.join(proj, '.claude'), type)],
  ['at .agents', 'coal/coalledger.json', (proj, out, type) => fs.symlinkSync(out, path.join(proj, '.agents'), type)],
];
for (const [type, ok, label] of [['junction', () => JUNCTION_OK, 'junction'], ['dir', () => DIRLINK_OK, 'directory symlink']]) {
  for (const [where, rel, plant] of linkLegs) {
    test(`14a: a ${label} planted ${where} never lets the project config read outside the project (capability-gated)`, (t) => {
      if (!ok()) { t.skip(`this seat cannot create a ${label} on this box`); return; }
      const { home, proj } = linkCase(t, type, (pr, out) => plant(pr, out, type), rel);
      const cfg = loadMergedConfig({ cwd: proj, home });
      assert.notStrictEqual(cfg.language, OUTSIDE_MARKER, 'the outside file was read through the planted link');
      let notices;
      assert.doesNotThrow(() => { notices = configNotices(proj, home); }, 'a refused read is absent, never a throw');
      assert.ok(notices.some((n) => n.includes('UNREADABLE')), 'the notice classifier refuses the escaping entry too (never reads it as a clean config): ' + JSON.stringify(notices));
    });
  }
}

test('14a control: the same config in a REAL .claude/coal folder inside the project is read (the witnesses above are not vacuous)', (t) => {
  const { home, proj } = sandbox();
  t.after(() => clean(home));
  fs.mkdirSync(path.join(proj, '.git'));
  fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.claude', 'coal', 'coalledger.json'), JSON.stringify({ language: OUTSIDE_MARKER }));
  assert.strictEqual(loadMergedConfig({ cwd: proj, home }).language, OUTSIDE_MARKER);
});

// 15b bounce 1 (the head's ruling): the expected folders are LITERAL (`<root>/.claude/coal` and its siblings), so a link at
// ANY component between the project root and the config is refused, wherever it points, a target inside the project included.
// The witness is the same marker; the control above (a real folder) proves the marker is readable when nothing is linked.
for (const [type, ok, label] of [['junction', () => JUNCTION_OK, 'junction'], ['dir', () => DIRLINK_OK, 'directory symlink']]) {
  for (const [where, plant] of [
    ['at .claude (target inside the project)', (proj, type2) => { fs.mkdirSync(path.join(proj, 'shared', 'coal'), { recursive: true }); fs.writeFileSync(path.join(proj, 'shared', 'coal', 'coalledger.json'), JSON.stringify({ language: OUTSIDE_MARKER })); fs.symlinkSync(path.join(proj, 'shared'), path.join(proj, '.claude'), type2); }],
    ['at .claude/coal (target inside the project)', (proj, type2) => { fs.mkdirSync(path.join(proj, '.claude')); fs.mkdirSync(path.join(proj, 'shared')); fs.writeFileSync(path.join(proj, 'shared', 'coalledger.json'), JSON.stringify({ language: OUTSIDE_MARKER })); fs.symlinkSync(path.join(proj, 'shared'), path.join(proj, '.claude', 'coal'), type2); }],
  ]) {
    test(`15b: a ${label} planted ${where} is refused too, the folder pin is literal (capability-gated)`, (t) => {
      if (!ok()) { t.skip(`this seat cannot create a ${label} on this box`); return; }
      const { home, proj } = sandbox();
      t.after(() => clean(home));
      fs.mkdirSync(path.join(proj, '.git'));
      plant(proj, type);
      assert.notStrictEqual(loadMergedConfig({ cwd: proj, home }).language, OUTSIDE_MARKER, 'the config behind a link inside the project was read');
      let notices;
      assert.doesNotThrow(() => { notices = configNotices(proj, home); }, 'a refused read is absent, never a throw');
      assert.ok(notices.some((n) => n.includes('UNREADABLE')), 'the notice classifier refuses it too: ' + JSON.stringify(notices));
    });
  }
}

// 29po X4 (T-110): with .claude a junction to an outside folder, the project notices are the same whether the candidate config
// exists there or not. Before the fix the walk's stat (which follows the link) reports the present one as unreadable.
test('29po X4: a candidate config behind a .claude junction to an outside folder gives the same notices whether it exists (capability-gated)', (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-29po-cl-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }));
  const repo = path.join(d, 'repo');
  const home = path.join(d, 'home');
  const outsideClaude = path.join(d, 'outside-claude');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(outsideClaude, 'coal'), { recursive: true });
  try { fs.symlinkSync(outsideClaude, path.join(repo, '.claude'), 'junction'); } catch { t.skip('this volume cannot make a folder junction (probe: symlinkSync with junction failed)'); return; }
  const target = path.join(outsideClaude, 'coal', 'coalledger.json');
  fs.writeFileSync(target, '{}\n');
  const present = configNotices(repo, home);
  fs.rmSync(target);
  const absent = configNotices(repo, home);
  assert.deepEqual(absent, present, 'the same notices whether or not the candidate exists behind the link');
});

// 32a U6 (R-034, the .native half only; node/runtime.md section 4: fs.realpathSync.native expands a Windows 8.3 short name, plain fs.realpathSync does not).
// findProjectRoot stops at home by comparing physical folders: a start folder spelled with an 8.3 name never equals home, so the walk climbs past it.
// RED: the marker planted ABOVE home is returned. The lexical fallback in physicalDir is kept as it is (a rule question, not this unit).
// The 8.3 spelling comes from the shell's ShortPath, probed live; skipped visibly on a volume that makes no 8.3 name for the sandbox folder.
function shortPathOf(dir) {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:P).ShortPath'],
    { env: { ...process.env, P: dir }, encoding: 'utf8', timeout: 20000 }).trim();
    return out && out !== dir ? out : null;
  } catch { return null; }
}
test('findProjectRoot U6: a start folder spelled with an 8.3 name stops at home and never returns a marker above it (Windows 8.3 probed; skipped visibly otherwise)', (t) => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-u6-long-name-')));
  try {
    const home = path.join(base, 'home');
    const proj = path.join(home, 'proj');
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(base, '.coalledger.json'), '{}'); // a marker ABOVE home: a walk that passes home returns it
    assert.strictEqual(sameFolder(findProjectRoot(proj, home)), sameFolder(proj), 'control: the long spelling stops at home and falls back to startDir');
    const shortBase = shortPathOf(base);
    if (!shortBase || !fs.existsSync(path.join(shortBase, 'home', 'proj'))) {
      t.skip('this volume makes no 8.3 short name for the sandbox folder (probed with ShortPath)');
      return;
    }
    const startDir = path.join(shortBase, 'home', 'proj');
    assert.strictEqual(sameFolder(findProjectRoot(startDir, home)), sameFolder(startDir), 'the walk stops AT home and falls back to startDir; the marker above home is never returned');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 33a (CI red on Windows after U6): the walk returns a root in its PHYSICAL spelling (physicalDir uses realpathSync.native). A test that names the same folder
// by its 8.3 short spelling must reconcile the two by folder identity, never by string. Red on the old string compare: the walk returns the long spelling
// and the short spelling is not equal to it. Probed live with ShortPath; skipped visibly on a volume that makes no 8.3 name for the sandbox folder.
test('33a: a root the walk returns in its physical spelling is the same folder as its 8.3 short spelling (identity compare; skipped visibly where no 8.3 name)', (t) => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-33a-long-name-')));
  try {
    const home = path.join(base, 'home');
    const proj = path.join(home, 'proj');
    const src = path.join(proj, 'src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(proj, '.coalledger.json'), '{}');
    const shortBase = shortPathOf(base);
    if (!shortBase || !fs.existsSync(path.join(shortBase, 'home', 'proj', 'src'))) {
      t.skip('this volume makes no 8.3 short name for the sandbox folder (probed with ShortPath)');
      return;
    }
    const shortSrc = path.join(shortBase, 'home', 'proj', 'src');
    const shortProj = path.join(shortBase, 'home', 'proj');
    assert.strictEqual(sameFolder(findProjectRoot(shortSrc, home)), sameFolder(shortProj), 'the walk finds the marker at the same folder under either spelling');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 33a bounce 1: says whether this run met CI's condition. Where the volume gives the sandbox root an 8.3 name, the home keeps it (plain realpath does not
// expand it, the native one does); where it gives none, the leg is skipped visibly, so the local run is never silently on the long spelling.
test('33a bounce 1: the sandbox home keeps its 8.3 spelling where the volume gives one (skipped visibly where it gives none)', (t) => {
  if (!SANDBOX_ROOT.short) { t.skip('no 8.3 name for the sandbox root on this volume (probed with ShortPath): this run does not meet the CI condition'); return; }
  const { home, proj } = sandbox();
  try {
    assert.notStrictEqual(home, fs.realpathSync.native(home), 'the home keeps its 8.3 spelling: plain realpath keeps it, the native one expands it');
    assert.ok(fs.existsSync(proj));
  } finally { clean(home, proj); }
});
