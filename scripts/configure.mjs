// Canon template: .github templates/overlay-coal-skill/scripts/configure.mjs (the {{TOOL}} template at f1c9a4d). This room's file holds its own keys and flags.
// CoalLedger configurator — edit .coalledger.json from the command line.
// Flags, parsing, validation, and help all come from one table
// (scripts/lib/config-schema.mjs, shared with verify.mjs): a key added there
// is automatically settable, validated, and documented here.
//
// Ported from CoalMine's scripts/configure.mjs (CWK-023, owner-signed ใบ D —
// configure.mjs is now a flock standard: config must be CLI-settable, not
// merely documented, per the 5-standard-systems requirement). Same SHAPE,
// not a re-derivation from description. Adaptations from CM's file, named:
//   - root-finding + candidate/fallback resolution import from OUR OWN
//     ./lib/config-load.mjs (findProjectRoot, projectConfigPath,
//     ownDirDefault) instead of a local findGitRoot copy or a separate
//     config-paths.mjs. CM duplicates its root walk locally only because a
//     CJS hook (hooks/_shared/node-config.js) cannot import an ESM lib; this
//     is an ESM script importing an ESM lib, so duplicating it would just be
//     a second source of truth for the same walk, not a real constraint.
//   - global-layer path via globalConfigPath(home) (config-load.mjs), not a
//     hand-built `path.join(home, '.claude', '.coalledger.json')`: CM's
//     literal builds that way and so ignores CLAUDE_CONFIG_DIR entirely;
//     globalConfigPath already honors it (claudeBaseDir), and loadMergedConfig
//     reads through that same function — a --global write must land where
//     the reader actually looks.
//   - parse via OUR parseJsonc(content) (jsonc.mjs), not CM's raw
//     stripJsonc(content)+JSON.parse(...): CM's own jsonc.mjs has no
//     proto-pollution guard at all (checked at source, board CWK-023) so its
//     configure.mjs never had a stronger option to reach for. Ours does
//     (built for loadMergedConfig's project-config read) — using the weaker
//     path here would be a live regression relative to what this room
//     already does for every OTHER read of the same untrusted file class. No
//     import of stripJsonc is needed: parseJsonc calls it internally, and
//     hadComments below is a raw substring check on the untouched content,
//     same as CM's.
//   - no legacy-key migration block: CoalLedger has never renamed or retired
//     a schema key (checked: `git log -p --follow -- scripts/lib/config-
//     schema.mjs`, every removed `key:` line in history is a `help:` text
//     reword of quickVsFull/severityFloor, same key both sides, never a
//     rename or deletion). Porting CM's dead branches (`conductor` ->
//     `enableConductor` etc — names that never existed here) would be
//     migrating retired keys this room never had.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CONFIG_SCHEMA, validateValue } from './lib/config-schema.mjs';
import { parseJsonc } from './lib/jsonc.mjs';
import { findProjectRoot, projectConfigPath, ownDirDefault, globalConfigPath } from './lib/config-load.mjs';
import { readRepoFileBounded, readRepoFileOutcome, readOnlyRefusal, writeRepoFile, mkdirRepoParents, RepoWriteRefused, MAX_CONFIG_BYTES } from './lib/repo-fs.mjs';
import { spawnSync } from 'child_process';
import { gitEnv } from './lib/git-env.mjs';
import { trackedState } from './lib/git-answer.mjs';

// BB-533 (29mh, the form of CoalFace 3552d9f): whether git's index tracks the legacy file. GIT_* is stripped from the child
// environment and the probe has a timeout. No git on the machine means not tracked, and the tracked line is then absent.
// 31a U2 (class i): a probe that hit its timeout did not answer, so the result is 'unknown' and the caller says so.
const TRACKED_PROBE_TIMEOUT_MS = 10000;
function trackedByGit(file, root) {
  // gitEnv strips the whole GIT_* family and sets a ceiling: git may look at the project root, never above its parent.
  try {
    const r = spawnSync('git', ['ls-files', '--error-unmatch', '--', path.basename(file)], { cwd: path.dirname(file), env: gitEnv(path.dirname(root)), encoding: 'utf8', timeout: TRACKED_PROBE_TIMEOUT_MS });
    return trackedState(r);
  } catch {
    return 'unknown';
  }
}

// BB-533 (29mh, the form of CoalFace 3552d9f): the legacy file is moved aside, never removed. Called after the new home is
// written. ONE rename is the only call that touches the legacy name; the backup is then read back and compared with the text
// the seeding read took (`snapshot`, before the BOM strip; null when that read did not take the file in full). A failed
// rename is reported and the file is kept only where an lstat still shows it. STATED LIMITS: the "earlier backup" word is one
// step stale (the lstat comes just before the rename, and the rename is what replaces a file); a change made after the
// read-back is not seen; a file held open by another process across the rename is reported by the compare, not prevented.
function moveLegacyAside(legacy, writePath, root, snapshot) {
  const bak = `${legacy}.bak`;
  if (snapshot === null) {
    process.exitCode = 1;
    console.error(`Warning: the legacy config ${legacy} could not be read in full, so it was not moved aside. The new config at ${writePath} does not include its settings; merge them by hand, then move ${legacy} aside yourself.`);
    return;
  }
  let st = null;
  try { st = fs.lstatSync(legacy); } catch { /* absent: the rename below reports it */ }
  if (st && st.isSymbolicLink()) {
    process.exitCode = 1;
    console.error(`Warning: the legacy config ${legacy} is a link, not a file; it was kept. The new config at ${writePath} is written. Remove the link by hand once it is no longer needed.`);
    return;
  }
  const tracked = trackedByGit(legacy, root);
  let replaced = false;
  try { fs.lstatSync(bak); replaced = true; } catch { /* no earlier backup */ }
  // 29np (BB-533, main's ruling 6): the mode is read BEFORE the rename, since the legacy name is gone after it. The room's one write-bit
  // test answers (readOnlyRefusal, repo-fs.mjs); the link case returned above, so st is a plain entry here or null (absent).
  const wasReadOnly = st !== null && readOnlyRefusal(legacy) !== null;
  try {
    fs.renameSync(legacy, bak);
  } catch (e) {
    const why = e.code || e.message;
    let stillThere = false;
    try { fs.lstatSync(legacy); stillThere = true; } catch { /* gone */ }
    process.exitCode = 1;
    if (stillThere) console.error(`Warning: the legacy config ${legacy} was kept: it could not be moved aside (${why}). The new config at ${writePath} is written; move ${legacy} aside by hand once it is no longer needed.`);
    else console.error(`Warning: the legacy config ${legacy} was not moved: it is not at its name any more (${why}). The new config at ${writePath} is written.`);
    return;
  }
  let back = null;
  try { back = readRepoFileBounded(bak, root, MAX_CONFIG_BYTES); } catch { back = null; }
  if (back === null) {
    process.exitCode = 1;
    console.error(`Warning: the backup ${bak} could not be read back, so it was not checked against what was migrated. The old settings are in it, and the new config at ${writePath} is written.`);
    return;
  }
  if (back !== snapshot) {
    process.exitCode = 1;
    console.error(`Warning: ${legacy} changed while migrating: the backup ${bak} holds a change the new config at ${writePath} does not include; merge it by hand, then delete the backup.`);
    return;
  }
  console.log(`Migrated the project config to ${writePath}; the old file is kept as ${bak}${wasReadOnly ? ', read-only as it was' : ''} ${replaced ? '(replaced an earlier backup)' : '(no earlier backup)'}.`);
  if (tracked === 'tracked') console.log(`${legacy} is tracked by git: commit its removal (git add -A -- ${legacy}). ${bak} is untracked and yours to keep or delete.`);
  // 31a U2: git did not answer, so the tracked line cannot be printed either way. Say so; the migration itself is unaffected.
  if (tracked === 'unknown') console.error(`Warning: git did not answer within ${TRACKED_PROBE_TIMEOUT_MS / 1000} s, so it is not known whether ${legacy} is tracked by git. If it is, commit its removal (git add -A -- ${legacy}).`);
}

// T-74 (29qx): a write target must be absent or a plain file. readOnlyRefusal (repo-fs.mjs) knows only the write bit, so it passed a folder or a
// link at the backup target, and the run overwrote the malformed config without its backup. A link is a symlink under lstat, so it is refused
// by the same non-file test. repo-fs.mjs is copied into plugin/, so the check lives here, in the one caller that needs it (configure.mjs is not shipped).
function targetRefusal(target) {
  let st;
  try { st = fs.lstatSync(target); } catch { return readOnlyRefusal(target); }
  if (!st.isFile()) return `${target}: is not a plain file (a folder, a link or another non-file); nothing was written -- move it aside and run again`;
  return readOnlyRefusal(target);
}

function printHelp() {
  const lines = [
    'CoalLedger Configurator Utility',
    'Usage: node scripts/configure.mjs [options]',
    '',
    'Options:',
  ];
  for (const spec of CONFIG_SCHEMA) {
    const flags = [`--${spec.key}`, ...(spec.flags || [])].join(', ');
    lines.push(`  ${flags.padEnd(48)} ${spec.help}`);
  }
  // CWK-120 row 8: this line printed a FIXED `~/.claude/.coalledger.json` while
  // the writer resolves the path through `globalConfigPath()`, which honours
  // CLAUDE_CONFIG_DIR — so a user who sets that variable was told the wrong
  // destination BY THE TOOL THAT WRITES IT. Derived from the same function the
  // write uses, so the help can never drift from the behaviour again.
  lines.push(`  ${'--global'.padEnd(48)} Write ${globalConfigPath()} (the global layer) instead of the project config`);
  lines.push(`  ${'--help, -h'.padEnd(48)} Show this help message`);
  lines.push('');
  lines.push('Examples:');
  lines.push('  node scripts/configure.mjs --language th --severityFloor high');
  lines.push('  node scripts/configure.mjs --disabledCanaries doc-leak,doc-rot');
  lines.push('  node scripts/configure.mjs --global --updateMode auto');
  console.log(lines.join('\n'));
}

// Parse one raw CLI value against a spec. Returns { value } or { error }.
function parseValue(spec, raw) {
  switch (spec.type) {
    case 'bool': {
      if (raw !== 'true' && raw !== 'false') {
        return { error: `${spec.key} needs true or false` };
      }
      return { value: raw === 'true' };
    }
    case 'int':
    case 'number': {
      // Number() (not parseInt) so a float like "5.9" or a garbage tail like "50abc"
      // is rejected outright rather than silently truncated to 5/50. validateValue
      // then enforces the int-vs-number + min/max contract — the SAME check
      // verify.mjs runs on the JSON value, so the CLI parser and the JSON
      // validator cannot drift apart. 'number' shares this body deliberately:
      // validateValue itself is what tells int and number apart (integer-ness),
      // this parser only needs to produce a JS number either way. No CoalLedger
      // schema key uses 'number' today (all ten are bool/enum/strArr/int) — this
      // case exists so the schema's own declared type space stays fully
      // supported, the same reason config-schema.mjs's validateValue carries it.
      const n = Number(raw);
      const err = validateValue(spec, n);
      if (err) return { error: `${spec.key} ${err}` };
      return { value: n };
    }
    case 'enum': {
      const v = (raw || '').toLowerCase();
      if (!spec.values.includes(v)) {
        return { error: `${spec.key} must be one of: ${spec.values.join(', ')}` };
      }
      // titleCase: no CoalLedger schema key sets this today (all 6 enum keys
      // are stored/compared lowercase — config-schema.mjs's own clampedRead
      // lowercases every enum read). Kept for shape parity with CoalMine
      // (defaultTier there IS titleCase) — a future key can opt in without
      // touching this parser.
      if (spec.titleCase && v !== 'auto') {
        return { value: v.charAt(0).toUpperCase() + v.slice(1) };
      }
      return { value: v };
    }
    case 'strArr': {
      if (raw === undefined) {
        return { error: `${spec.key} needs a comma-separated value (pass "" to clear the list)` };
      }
      if (raw === '' || raw === '""') return { value: [] };
      let items = raw.split(',').map((s) => s.trim()).filter(Boolean);
      // lower: no CoalLedger schema key sets this today (disabledCanaries is
      // deliberately free-form/case-as-typed — config-schema.mjs's own header
      // says membership is not validated). Kept for shape parity with
      // CoalMine, which DOES lower disabledCanaries/watchedExtensions.
      if (spec.lower) items = items.map((s) => s.toLowerCase());
      return { value: items };
    }
    default:
      return { error: `internal: unknown spec type '${spec.type}'` };
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }

  // --global targets the global layer (~/.claude/.coalledger.json); default targets
  // the project config. Hooks merge the two per key, project wins (mergeSafety).
  //
  // Per-project READ follows projectConfigPath's rail (namespace campaign
  // #69+#39, owner-designated 2026-08-08 — see config-load.mjs's own header
  // for the full precedence): own-dir -> other known agent dirs -> LEGACY
  // root dotfile. WRITE goes back to wherever the config was found, EXCEPT a
  // config found at the LEGACY location migrates on this write (ported from
  // CM's INSPECT MEDIUM 2, 2026-08-08, CWK-023: to ownDirDefault, the first
  // agent dir the project ALREADY HAS on disk, never a bare `.claude` — a
  // project that only uses `.agents`/`.gemini` must not get a foreign
  // `.claude/` planted into it) — move-on-CONFIG-WRITE-only (Phoenix #5, a
  // hook never performs this move on a mere read; configure.mjs is a CLI
  // script the user/agent explicitly runs). A config found at another
  // new-shape candidate (e.g. `.agents/coal/coalledger.json`) is NOT
  // force-migrated between agent dirs — it is written back where it already
  // lives.
  const globalIdx = args.indexOf('--global');
  const isGlobal = globalIdx !== -1;
  if (isGlobal) args.splice(globalIdx, 1);
  const projectRoot = findProjectRoot(process.cwd());
  // UMB-133: BOTH legacy shapes migrate on write — the nested
  // `.claude/.coalledger.json` as well as the root `.coalledger.json`. A
  // deprecation whose migration fires for one legacy shape and not the other
  // would be two rules wearing one name (and the README would have to describe
  // the asymmetry to be true). `readPath` is whichever candidate the read walk
  // returned, so at most one of these can match it.
  const legacyPaths = [path.join(projectRoot, '.claude', '.coalledger.json'), path.join(projectRoot, '.coalledger.json')];
  const readPath = isGlobal
    ? globalConfigPath()
    : projectConfigPath(process.cwd());
  const migrating = !isGlobal && legacyPaths.includes(readPath);
  const writePath = isGlobal
    ? readPath
    : (migrating ? ownDirDefault(projectRoot) : readPath);

  let cfg = {};
  let hadComments = false;
  // Read once via try/catch (no existsSync precheck) so there is no check-to-use gap.
  // BOM strip via charCodeAt (same mechanism as config-load.mjs's readJsonc,
  // this room's own established shape) — never a typed regex escape/literal
  // for U+FEFF: this room's own hard-won lesson is that a raw BOM character
  // pasted into source gets silently converted to a real char by the tool
  // layer, which is exactly what a first draft of this line did.
  // CWK-137: readPath is a repo-derived (project) or home (global) file -- a plain
  // fs.readFileSync here opened a FIFO/device/escaping-symlink target unconditionally.
  // root=null for the global file (a home-file read, kind-gated + bounded, no
  // containment, matching config-load.mjs's own readJsonc); root=projectRoot for the
  // project file (must resolve inside the project).
  const readRoot = isGlobal ? null : projectRoot;
  // 29kz (T-59) / BB-533: a LEGACY file is read through one descriptor; its text is the snapshot the backup is compared with
  // after the move. Taken before the BOM strip, so the compare is like with like.
  // 29mo (T-69): only "no file" (ENOENT) is an empty config. A file that EXISTS and cannot be read is a refusal here, before anything is
  // written: the run names the file and the code and exits 1, and the file, the new home and any .bak are left as they were.
  const readOut = readRepoFileOutcome(readPath, readRoot, MAX_CONFIG_BYTES);
  if (readOut.status === 'refused') {
    // An over-bound file keeps its own wording: it is a file the run does not read, so it is not moved or changed (the legacy move named it so before 29mo).
    const advice = readOut.code === 'ECONFIGTOOLARGE' ? `the file is over the ${MAX_CONFIG_BYTES}-byte read bound, so it was not moved or changed`
      : readOut.phase === 'inspect' ? 'check that the file is reachable and run again' : '';
    const why = readOut.phase === 'inspect' ? `could not be inspected (${readOut.code})` : `could not be read (${readOut.code})`;
    console.error(`FAIL ${readPath}: ${why}; nothing was written${advice ? ` -- ${advice}` : ''}`);
    process.exitCode = 1;
    return;
  }
  const legacySnapshot = migrating && readOut.status === 'ok' ? { text: readOut.text } : null;
  let rawConfig = readOut.status === 'ok' ? readOut.text : null;
  if (rawConfig !== null && rawConfig.charCodeAt(0) === 0xfeff) rawConfig = rawConfig.slice(1);
  let malformed = false; // 29mo (T-70): the malformed backup is written below, after every target is checked, never here
  if (rawConfig !== null) {
    try {
      hadComments = rawConfig.includes('//');
      const parsed = parseJsonc(rawConfig); // proto-pollution-guarded parse (jsonc.mjs)
      // CWK-120 row 4 / the flock class (main's `.github` adjudication #14): the
      // old `|| {}` only caught a FALSY parse, so a VALID JSON body that is not a
      // plain object — `[]`, `"str"`, `42` — was carried forward AS the config:
      // the key assignment below then landed on an array or was dropped onto a
      // primitive, and the write-back shipped a config no reader can use. The
      // READ side already refuses exactly this (`config-load.mjs` readJsonc:
      // `parsed && typeof parsed === 'object' && !Array.isArray(parsed)`), so the
      // predicate is mirrored rather than invented. Routed into the EXISTING
      // malformed path (backup + warn + non-zero exit) by throwing here: "not an
      // object" is malformed for this consumer, and a second handler would be a
      // second place to keep in step.
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('top-level config value is not a JSON object');
      }
      cfg = parsed;
    } catch {
      // Fail loud (scripts-quality §1): a malformed config we silently overwrite is a partial failure the user must notice. The backup
      // and the non-zero exit are written below, once every target of this run has been checked (29mo, T-70).
      malformed = true;
    }
  }

  // Flag lookup: --<key> plus every alias in the table.
  const flagMap = new Map();
  for (const spec of CONFIG_SCHEMA) {
    flagMap.set(`--${spec.key}`, spec);
    for (const f of spec.flags || []) flagMap.set(f, spec);
  }

  for (let i = 0; i < args.length; i++) {
    const spec = flagMap.get(args[i]);
    if (!spec) {
      console.error(`Error: Unrecognized option '${args[i]}'`);
      printHelp();
      process.exitCode = 1;
      return;
    }
    const parsed = parseValue(spec, args[++i]);
    if (parsed.error) {
      console.error(`Error: ${parsed.error}`);
      process.exitCode = 1;
      return;
    }
    cfg[spec.key] = parsed.value;
  }

  // 29mo (T-70): every target this run will write is checked BEFORE the first write. A read-only config, a read-only malformed backup
  // and a read-only migration backup each refuse the run by name, and then nothing is written at all (no new home, no .bak, no temp).
  const backupPath = `${readPath}.bak`;
  const targets = [];
  if (migrating || malformed) targets.push(backupPath);
  targets.push(writePath);
  for (const target of new Set(targets)) {
    const refusal = targetRefusal(target);
    if (refusal !== null) {
      console.error(`FAIL ${refusal}`);
      process.exitCode = 1;
      return;
    }
  }
  if (malformed) {
    // Fail loud: a malformed config the run overwrites is a partial failure the user must notice, so the exit code is set even though the
    // run continues from defaults (the old config is backed up where possible).
    process.exitCode = 1;
    try {
      // CWK-137: the .bak is written FROM THE BYTES ALREADY READ (rawConfig, via the bounded reader above), through the SAME contained
      // writer the real config write uses below — never `fs.copyFileSync(readPath, readPath + '.bak')`, which re-opens readPath and would
      // copy a SYMLINK TARGET's bytes into the backup (CoalMine's PoC-3: a `.bak` that way held `SECRET_TOKEN`). The target readPath
      // itself is still refused the same way any other write target is — writeRepoFile throws on an existing symlink/non-file there.
      writeRepoFile(backupPath, rawConfig, readRoot);
      console.warn(`Warning: existing config is malformed — backed it up to ${backupPath} and rebuilding.`);
    } catch (bakErr) {
      // T-74 (29qx): a backup that cannot be written stops the rebuild, so the malformed config is never overwritten without its backup. The
      // pre-write check (targetRefusal) refuses a folder or a link at this target first; this branch is reached only by a race or an I/O error.
      console.error(`FAIL ${bakErr.message}; nothing was written`);
      return;
    }
  }

  try {
    // 16f A (CWK2-042): the folder is made only after the chain from the project root is judged (a refused target makes nothing); writeRoot is null for the home file.
    // Named divergence (29v): the --global write has no containment root by design: its path is globalConfigPath(), chosen by the user's flag and CLAUDE_CONFIG_DIR, never by a repository, and writeRepoFile still refuses an existing link or non-file at that target.
    const writeRoot = isGlobal ? null : projectRoot;
    mkdirRepoParents(path.dirname(writePath), writeRoot);
    // CWK-137: a plain fs.writeFileSync FOLLOWS a symlink at the destination
    // (node/runtime.md §5) -- a repo-planted symlink at writePath would have written
    // this config's JSON into whatever it points at (CoalMine's PoC-2 class:
    // scripts/install.mjs's upsertConfig writing through a repo-planted symlink into
    // ~/.bashrc). writeRepoFile refuses an existing symlink/non-file target and
    // replaces via temp+rename, which swaps the directory entry rather than writing
    // through it. writeRoot mirrors readRoot: null for the global (home) file, the
    // project root otherwise.
    writeRepoFile(writePath, JSON.stringify(cfg, null, 2) + '\n', writeRoot);
    // BB-533 (29mh): the legacy root file is never removed. It is moved aside
    // AFTER the new-home write above succeeded, and only when this write
    // actually migrated it (readPath was the legacy file and writePath moved
    // away from it): one rename to `<legacy>.bak`, then a read-back compare.
    // Nothing is decided at one moment and destroyed at a later one.
    if (migrating && writePath !== readPath) {
      moveLegacyAside(readPath, writePath, readRoot, legacySnapshot === null ? null : legacySnapshot.text);
    }
    if (hadComments) {
      console.warn('Note: inline comments were stripped (this tool writes plain JSON). Every key stays documented in platform-configs/.coalledger.json.');
    }
    console.log(`Successfully updated configuration in: ${writePath}`);
    console.log(JSON.stringify(cfg, null, 2));
  } catch (e) {
    // 32a U3: a refusal from the contained writer is one FAIL line, the same shape as the pre-write refusals above, with the old file kept (the
    // writer refuses and never writes in place). Any other failure keeps its Error line.
    if (e instanceof RepoWriteRefused) console.error(`FAIL ${e.message}; nothing was written`);
    else console.error(`Error: Failed to write to config file: ${e.message}`);
    process.exitCode = 1;
  }
}

// LOW-3 (r33 INSPECT): a bare `main();` here means IMPORTING this module
// (rather than spawning it) runs the CLI against whatever process.argv the
// importer happens to carry, silently setting the IMPORTER's own
// process.exitCode.
//
// MED-3 (r34 INSPECT): the original guard here compared import.meta.url
// against pathToFileURL(process.argv[1]) -- a LEXICAL compare, since
// import.meta.url is the loader's REALPATH of the entry while argv[1] is
// only path.resolve'd. Through a junction or a symlinked ~/.claude the two
// never matched and the guard FAILED OPEN: `configure.mjs --bad-flag`
// printed nothing and exited 0, reading as a clean bill. This room paid for
// the identical lexical-vs-realpath defect at CWK-078.
// fs.realpathSync.native on BOTH sides (.native, never plain -- plain does
// not expand a Windows 8.3 short name, AGENTS.md Hard-won lessons); an
// unresolvable path fails CLOSED (treated as NOT the entry) inside a
// try/catch that never throws past it -- an importer must still see its own
// exit code untouched (LOW-3). Duplicated per file, not shared: three of
// this room's six guarded scripts ship standalone into a copied skill
// folder with no scripts/lib sibling, so a shared helper would break the
// self-contained-engine property -- kept identical across all six rather
// than splitting the idiom three-and-three.
function isMainModule(url) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync.native(fileURLToPath(url)) === fs.realpathSync.native(process.argv[1]);
  } catch {
    return false;
  }
}
if (isMainModule(import.meta.url)) {
  main();
}
