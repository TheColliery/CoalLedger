#!/usr/bin/env node
// CoalLedger dist build — assemble a CLEAN `plugin/` from source so the Claude
// Code marketplace serves ONLY the plugin (manifest + hooks + skills + the
// engine under scripts/lib), never the repo's gate scripts, fixtures, docs, or
// design files. Mirrors the CoalWash build-plugin shape; marketplace.json
// `source` points at ./plugin. Run after editing hooks/skills/scripts-lib/
// plugin.json — verify.mjs FAILs on drift. Node built-ins only.
//
// Named divergence from the hook-only siblings (one-flock rule: name it where
// it lives): CoalLedger ships `scripts/lib/` in the dist because the hooks/
// conductor and the Stop drift hook import those modules at runtime, so hook
// and engine can never diverge. The doc-structure SKILL no longer runs the
// engine from there — it runs its OWN self-contained copy at
// the dist-only engine dir plugin/skills/doc-structure/lib/, generated below
// (see GENERATED). CWK-075: that path is written WITHOUT backticks on purpose --
// it exists only in the built dist, never in source, so a backticked form would be
// a citation this repo cannot resolve. The source it is generated FROM is
// `scripts/lib/md-checks.mjs`, which is the durable pointer. Tests are
// filtered out of the dist; fixtures live under scripts/fixtures/ (outside
// every DIST_ITEM) so they never ship. Board #40 fixback: build-time-only
// libs (desc-cap.mjs, claude-ai-trim.mjs — consumed only by verify.mjs and
// build-claude-ai-zips.mjs, neither of which ships) are filtered out the
// same way, per-file (BUILD_ONLY_LIB_NAMES below), not by directory.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirRepoParents, writeRepoFile, RepoWriteRefused } from './lib/repo-fs.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(repo, 'plugin');

// EXACTLY what a Claude Code plugin loads — nothing the marketplace clone
// carries that a user does not need.
export const DIST_ITEMS = [
  path.join('.claude-plugin', 'plugin.json'),
  // 29mq (the icon form): the listing icon sits at the PLUGIN ROOT, where the manifest's "icon": "./icon.png" points, never inside .claude-plugin/. A PNG copied byte for byte (cpSync, never a text read).
  'icon.png',
  'commands',
  'hooks',
  'skills',
  path.join('scripts', 'lib'),
  // order 29c (the Antigravity route): AG registers a FOLDER holding plugin.json and hooks.json at its root, runs a hook command from the folder
  // holding hooks.json, and reads the logo inside the installed folder. Claude Code reads .claude-plugin/plugin.json and hooks/hooks.json, never these
  // root paths, so the three items below ride beside the Claude Code entries without changing what that route loads.
  'plugin.json',
  'hooks.json',
  'assets',
];

// GENERATED engine copy: dist-relative path -> the ONE source it is copied from.
//
// doc-structure's SKILL.md tells the agent to run the AST engine. A skill folder
// must be SELF-CONTAINED, because it travels alone (a claude.ai ZIP upload, any
// standalone consumer) where no plugin root exists and a `<plugin root>/...` or
// `../../scripts/lib/...` instruction points at nothing. So the build copies the
// engine INTO the skill as `./lib/`, and SKILL.md invokes it relatively.
//
// The SOURCE stays single (`scripts/lib/`) — this is build OUTPUT, never
// hand-edited, and checkDist byte-checks it against that source like everything
// else under plugin/. Tracking a second copy as SOURCE was the rejected
// alternative: it forks the engine the day a standalone consumer appears.
// md-checks.mjs imports './md-ast.mjs', so both files must land side by side.
export const SKILL_ENGINE_DIR = path.join('skills', 'doc-structure', 'lib');
// CWK-073: doc-quality's `emDash` rule is the SAME shape one skill over --
// its own self-contained engine copy, generated from the same single
// source (`scripts/lib/emdash.mjs`), never a second hand-tracked file.
export const DOC_QUALITY_ENGINE_DIR = path.join('skills', 'doc-quality', 'lib');
// T-20 (order 29z): doc-consistency's translation-pair pass is the same shape, a self-contained engine in its skill folder.
export const DOC_CONSISTENCY_ENGINE_DIR = path.join('skills', 'doc-consistency', 'lib');
// T-21 (order 29z): doc-standard's repository-scope pass is the same shape, a self-contained engine in its skill folder.
export const DOC_STANDARD_ENGINE_DIR = path.join('skills', 'doc-standard', 'lib');
// 36a (T-134): doc-leak's gate reads docLeak through the config clamp, the translation-pairs shape, one self-contained engine in its skill folder.
export const DOC_LEAK_ENGINE_DIR = path.join('skills', 'doc-leak', 'lib');
export const GENERATED = new Map([
  // CWK-137: repo-fs.mjs (the bounded, kind-gated repo-path reader) rides beside
  // md-checks.mjs the same way md-ast.mjs already does -- md-checks.mjs's own
  // cross-file anchor read and the CLI's primary file read both import it, so a
  // self-contained skill copy needs its own copy, same mechanism, same reason.
  ...['md-ast.mjs', 'md-checks.mjs', 'repo-fs.mjs'].map((f) => [
    path.join(SKILL_ENGINE_DIR, f),
    path.join('scripts', 'lib', f),
  ]),
  [path.join(DOC_QUALITY_ENGINE_DIR, 'emdash.mjs'), path.join('scripts', 'lib', 'emdash.mjs')],
  // CWK-101: lang-mechanics.mjs is doc-quality's SECOND self-contained
  // engine, generated the identical way, into the SAME skill dir, alongside
  // (not importing) emdash.mjs -- each engine stands alone.
  [path.join(DOC_QUALITY_ENGINE_DIR, 'lang-mechanics.mjs'), path.join('scripts', 'lib', 'lang-mechanics.mjs')],
  // CWK-137: emdash.mjs and lang-mechanics.mjs each need their OWN bounded-read
  // helper too (their CLI entry points read a repo-derived file path directly) --
  // a second copy of repo-fs.mjs, same file, same "each engine stands alone" rule:
  // this one is imported by BOTH siblings in this dir, which is fine, since
  // neither imports the OTHER, only this shared leaf.
  [path.join(DOC_QUALITY_ENGINE_DIR, 'repo-fs.mjs'), path.join('scripts', 'lib', 'repo-fs.mjs')],
  // T-20: translation-pairs.mjs imports repo-fs.mjs (kind-gated reads) and git-env.mjs (the git spawn's env), so both
  // ride beside it in the skill folder, each copied from its one source.
  ...['translation-pairs.mjs', 'repo-fs.mjs', 'git-env.mjs'].map((f) => [
    path.join(DOC_CONSISTENCY_ENGINE_DIR, f),
    path.join('scripts', 'lib', f),
  ]),
  // The two engines read `translationPairs` and `emDash` through the config cascade, so each skill copy
  // carries the cascade (config-load.mjs imports config-schema.mjs and jsonc.mjs), each copied from its one source.
  ...['config-load.mjs', 'config-schema.mjs', 'jsonc.mjs', 'project-root.cjs'].map((f) => [
    path.join(DOC_CONSISTENCY_ENGINE_DIR, f),
    path.join('scripts', 'lib', f),
  ]),
  ...['config-load.mjs', 'config-schema.mjs', 'jsonc.mjs', 'project-root.cjs'].map((f) => [
    path.join(DOC_QUALITY_ENGINE_DIR, f),
    path.join('scripts', 'lib', f),
  ]),
  // T-21: repo-standard.mjs imports repo-fs.mjs (the bounded, kind-gated reader), so that leaf rides beside it.
  ...['repo-standard.mjs', 'repo-fs.mjs'].map((f) => [
    path.join(DOC_STANDARD_ENGINE_DIR, f),
    path.join('scripts', 'lib', f),
  ]),
  // 36a (T-134): doc-leak-gate.mjs imports repo-fs.mjs (the run list reader) and the config cascade, so each rides beside it in the skill folder.
  ...['doc-leak-gate.mjs', 'repo-fs.mjs', 'config-load.mjs', 'config-schema.mjs', 'jsonc.mjs', 'project-root.cjs'].map((f) => [
    path.join(DOC_LEAK_ENGINE_DIR, f),
    path.join('scripts', 'lib', f),
  ]),
]);

const isTest = (p) => /\.test\.[cm]?js$/.test(p);

// board #40 fixback (INSPECT F2): unlike every other file under scripts/lib/,
// desc-cap.mjs/claude-ai-trim.mjs/pointer-check.mjs exist ONLY for build-time
// tooling (verify.mjs's own frontmatter gate, build-claude-ai-zips.mjs) --
// no hook or skill imports them at runtime, so the wholesale scripts/lib
// DIST_ITEM copy (see the header comment's own stated reason: "the
// hooks/conductor and the Stop drift hook import those modules at runtime")
// was shipping dead bytes into every install. Matched by basename, not full
// path, since fs.cpSync's filter callback receives absolute paths while
// checkDist's own filesUnder walk uses repo-relative ones -- a basename
// check is correct either way.
//
// emdash.mjs (CWK-073) joins this set for the IDENTICAL reason -- no hook
// reads it from the wholesale `scripts/lib` path either -- but it is NOT in
// the same situation as the other three: doc-quality's SKILL DOES need it,
// via its own GENERATED self-contained copy (above), the same shape
// md-ast.mjs/md-checks.mjs already ship for doc-structure. BUILD_ONLY_LIB_NAMES
// and GENERATED are independent mechanisms -- excluding a file from the
// wholesale copy says nothing about whether it is ALSO the source of a
// generated skill-local copy, and emdash.mjs is the first file in this room
// to be both at once.
// R14 (CWK-124/185): release-shape.mjs, asset-upload-mode.mjs and release-prune.mjs are the
// release workflow's derive/decide/prune libraries -- CI-time tooling like desc-cap.mjs, never
// read by a hook or a skill, so the wholesale scripts/lib copy must not ship them.
// secret-scan.mjs (R14, CWK-174) is the house secret scan's library: the repo's own git gate calls it, no installed
// plugin does, so it stays out of plugin/ for the same reason.
// The git-spawn census (git-env-census.mjs, its vectors file and this room's git-env-pins.mjs; 09a, adopted from the .github canon) is a development gate: verify.mjs and
// the tests call it, no hook, skill or command does, so it stays out of plugin/ like the other CI-time libraries (it shipped by accident through beta.3). git-env.mjs, the helper
// every git spawn imports, is a different matter and still ships.
// The test runner (wave-run.mjs, stdout-sync.mjs, machine-reading.mjs adopted by blob id from the .github canon, and this room's test-plan.mjs, 09a) is likewise a development tool
// that scripts/test.mjs calls and nothing installed does; it replaces test-spawn.mjs (08b), which was build-only for the same reason.
// agy-probe.mjs (order 29c) is the same kind of tool: only scripts/agy-validate.test.mjs imports it, to probe the agy CLI from the test.
// 36a (T-134): doc-leak-gate.mjs is an engine a skill runs from its own GENERATED copy (the translation-pairs.mjs shape), so the
// wholesale scripts/lib copy does not ship it.
const BUILD_ONLY_LIB_NAMES = new Set(['project-root.js', 'owner-stand-in.cjs', 'desc-cap.mjs', 'claude-ai-trim.mjs', 'pointer-check.mjs', 'emdash.mjs', 'lang-mechanics.mjs', 'release-shape.mjs', 'asset-upload-mode.mjs', 'release-prune.mjs', 'secret-scan.mjs', 'test-plan.mjs', 'wave-run.mjs', 'stdout-sync.mjs', 'machine-reading.mjs', 'git-env-census.mjs', 'git-env-census.vectors.mjs', 'git-env-pins.mjs', 'front-door-links.mjs', 'agy-probe.mjs', 'translation-pairs.mjs', 'repo-standard.mjs', 'git-answer.mjs', 'doc-leak-gate.mjs']);
const isBuildOnlyLib = (p) => BUILD_ONLY_LIB_NAMES.has(path.basename(p));
const isDistExcluded = (p) => isTest(p) || isBuildOnlyLib(p);

// TEXT_EXTS grounded in what actually ships: every extension found under
// DIST_ITEMS today. Non-text/unlisted extensions stay strict byte-compare —
// the mechanism must not silently normalize a future binary asset.
const TEXT_EXTS = new Set(['.js', '.cjs', '.json', '.md', '.mjs']);

// Byte-compare two files, EOL-agnostic on TEXT_EXTS only (board #47's
// `.gitattributes` eol=lf can still leave a stale core.autocrlf checkout with
// CRLF bytes for byte-identical content). Never a blanket \r strip -- a LONE
// bare \r (not followed by \n) is real content, not a line-ending artifact,
// and must still cause a mismatch.
function filesMatch(a, b) {
  const bufA = fs.readFileSync(a);
  const bufB = fs.readFileSync(b);
  if (bufA.compare(bufB) === 0) return true;
  const ext = path.extname(a);
  if (ext !== path.extname(b) || !TEXT_EXTS.has(ext)) return false;
  // latin1, not utf8: utf8 maps every INVALID byte to U+FFFD, so two files
  // differing only in invalid-UTF-8 bytes would decode to the SAME string and
  // report a false match -- exactly the corruption class this gate exists to
  // catch. latin1 is a lossless 1:1 byte<->char mapping (no byte class ever
  // collapses); CRLF bytes normalize identically to utf8 for the ASCII range.
  const crlfToLf = (buf) => buf.toString('latin1').replace(/\r\n/g, '\n');
  return crlfToLf(bufA) === crlfToLf(bufB);
}

// 29d CWK2-079: a link or junction in a source the build copies is refused by name, never copied as a link and never followed. Walks with lstat;
// a source that is absent is left to the copy below, which fails on its own. Runs BEFORE the dist is removed, so a refused build leaves plugin/ as it was.
// 29d c2 (r34 M1): the first link on the path from `root` down to `rel`, component by component with lstat. `root` itself is not walked, and a link
// at a PARENT component is found as well as the entry's own. Null when there is none, or when the path is absent. The 15b folder walk
// (repo-fs.mjs folderChainIsPlain) is internal there, and exporting it would change the generated skill copies, so the same lstat rule is written here.
function firstLinkAbove(root, rel) {
  let cur = '';
  for (const part of rel.split(path.sep)) {
    cur = cur ? path.join(cur, part) : part;
    let st;
    try { st = fs.lstatSync(path.join(root, cur)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (st.isSymbolicLink()) return cur;
  }
  return null;
}

function assertNoLinks(root, rel) {
  const link = firstLinkAbove(root, rel);
  if (link !== null) throw new Error(`${link}: a link or junction in the source tree is refused (the build copies files, never links)`);
  let st;
  try { st = fs.lstatSync(path.join(root, rel)); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (st.isDirectory()) for (const n of fs.readdirSync(path.join(root, rel))) assertNoLinks(root, path.join(rel, n));
}

export function buildDist(distRoot = dist, srcRoot = repo) {
  // 29f T-12: a link as the dist root is refused by name before anything is removed; the removal below never reaches through it.
  let distRootSt = null;
  try { distRootSt = fs.lstatSync(distRoot); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; }
  if (distRootSt && distRootSt.isSymbolicLink()) throw new Error(`${path.basename(distRoot)}: a link or junction at the dist root is refused (the build removes and rewrites plugin/, and never through a link)`);
  for (const rel of DIST_ITEMS) assertNoLinks(srcRoot, rel);
  for (const [, srcRel] of GENERATED) assertNoLinks(srcRoot, srcRel);
  fs.rmSync(distRoot, { recursive: true, force: true });
  for (const rel of DIST_ITEMS) {
    const src = path.join(srcRoot, rel);
    const dst = path.join(distRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true, filter: (s) => !isDistExcluded(s) }); // recursive always; EXCLUDE *.test.* + build-only libs — dev-only tooling never ships (clean-clone)
  }
  for (const [distRel, srcRel] of GENERATED) {
    const dst = path.join(distRoot, distRel);
    mkdirRepoParents(path.dirname(dst), distRoot); // 29d: the link-refusing helpers, never a bare mkdir + copy that follows a link at dst or a parent of dst
    writeRepoFile(dst, fs.readFileSync(path.join(srcRoot, srcRel)), distRoot);
  }
}

// Every source file under DIST_ITEMS must exist in distRoot AND match
// byte-for-byte, distRoot must hold nothing under those items without a source
// (orphan), and no top-level entry may exist that no DIST_ITEM accounts for.
// Returns [] when in sync.
// CWK-120 row 3 (CodeRabbit, `filesUnder`'s `existsSync` bail below): a DIST_ITEM
// whose SOURCE is absent contributes NOTHING in either direction — `filesUnder`
// returns [] for a missing path, so the forward walk finds no files to compare and
// the orphan walk finds no dist copy either. Delete `hooks/` from both trees and
// the gate reports IN SYNC: its own contract ("every source file under DIST_ITEMS
// must exist in distRoot") is silently vacuous for a whole missing item, and the
// plugin ships without a capability with a green gate behind it.
// Exported (and root-parameterised) because that is the testable seam: an absent
// source cannot be simulated against the real repo without mutating the tree.
export function missingDistSources(srcRoot = repo) {
  return DIST_ITEMS.filter((rel) => !fs.existsSync(path.join(srcRoot, rel)));
}

export function checkDist(distRoot = dist, srcRoot = repo) {
  const out = [];
  // 29f T-12: a linked dist root is named and not walked through (the walk would compare, or recurse into, whatever the link points at).
  let distRootSt = null;
  try { distRootSt = fs.lstatSync(distRoot); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; }
  if (distRootSt && distRootSt.isSymbolicLink()) { out.push(`symlink plugin/ root (refused, not followed): ${path.basename(distRoot)}`); return out; }
  for (const rel of missingDistSources(srcRoot)) out.push(`missing source DIST_ITEM: ${rel} (nothing to ship, and nothing compared)`);
  const filesUnder = (root, rel) => {
    if (isDistExcluded(rel)) return []; // excluded from the dist -> excluded here too, both directions
    const abs = path.join(root, rel);
    let st;
    try { st = fs.lstatSync(abs); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } // absent is nothing to compare; any other failure is loud
    // 29d CWK2-079: a link is named and never followed: a dangling link would pass as absent, and a link to a parent would recurse without end.
    if (st.isSymbolicLink()) { out.push(`symlink in DIST_ITEM (refused, not followed): ${rel}`); return []; }
    if (st.isDirectory()) return fs.readdirSync(abs).flatMap((n) => filesUnder(root, path.join(rel, n)));
    return [rel];
  };
  // 29d c2 (r34 M1): a link at a parent component names the item and skips it in that tree, instead of comparing or recursing through it.
  const linkAboveItem = (root, item) => {
    const link = firstLinkAbove(root, item);
    if (link === null) return false;
    out.push(`symlink in DIST_ITEM (refused, not followed): ${link}`);
    return true;
  };
  for (const item of DIST_ITEMS) {
    const srcLinked = linkAboveItem(srcRoot, item);
    for (const rel of srcLinked ? [] : filesUnder(srcRoot, item)) {
      const d = path.join(distRoot, rel);
      if (!fs.existsSync(d)) out.push(`missing in plugin/: ${rel}`);
      else if (!filesMatch(path.join(srcRoot, rel), d)) out.push(`stale in plugin/: ${rel}`);
    }
    const distLinked = linkAboveItem(distRoot, item);
    for (const rel of distLinked ? [] : filesUnder(distRoot, item)) {
      if (GENERATED.has(rel)) continue; // build output, byte-checked against its own source below
      if (!fs.existsSync(path.join(srcRoot, rel))) out.push(`orphan in plugin/ (no source): ${rel}`);
    }
  }
  // The generated engine copy: present + byte-identical to the ONE source.
  for (const [distRel, srcRel] of GENERATED) {
    const d = path.join(distRoot, distRel);
    const s = path.join(srcRoot, srcRel);
    // The source side is asserted too (CWK-120 row 3's own class one layer down):
    // without it `filesMatch` would THROW ENOENT on an absent generator source —
    // a gate crash instead of an enumerated FAIL line (scripts-quality §1).
    if (!fs.existsSync(s)) out.push(`missing source for generated copy: ${srcRel} (would generate ${distRel})`);
    else if (!fs.existsSync(d)) out.push(`missing in plugin/ (generated from ${srcRel}): ${distRel}`);
    else if (!filesMatch(s, d)) out.push(`stale in plugin/ (generated from ${srcRel}): ${distRel}`);
  }
  const allowedTops = new Set(DIST_ITEMS.map((rel) => rel.split(path.sep)[0]));
  if (fs.existsSync(distRoot)) {
    for (const name of fs.readdirSync(distRoot)) {
      if (!allowedTops.has(name)) out.push(`orphan top-level in plugin/ (no DIST_ITEM): ${name}`);
    }
  }
  return out;
}

// MED-3 (r34 INSPECT): the original guard here compared import.meta.url
// against pathToFileURL(process.argv[1]) -- a LEXICAL compare, since
// import.meta.url is the loader's REALPATH of the entry while argv[1] is
// only path.resolve'd. Through a junction or a symlinked ~/.claude the two
// never matched and `build-plugin.mjs --check` in a symlinked CI checkout
// would pass SILENTLY. This room paid for the identical lexical-vs-realpath
// defect at CWK-078.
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
  if (process.argv.includes('--check')) {
    const f = checkDist();
    if (f.length) {
      console.error('plugin/ dist OUT OF SYNC:\n' + f.map((x) => '  ' + x).join('\n') + '\n-> run: node scripts/build-plugin.mjs');
      process.exitCode = 1;
    } else {
      console.log('plugin/ dist in sync with source.');
    }
  } else {
    // 32a U3: a refused write (the contained writer keeps the old file) is one FAIL line and exit 1, not a stack trace.
    try {
      buildDist();
      console.log('plugin/ dist built (plugin.json + commands + hooks + skills + scripts/lib) from source.');
    } catch (e) {
      if (!(e instanceof RepoWriteRefused)) throw e;
      console.error(`FAIL ${e.message}`);
      process.exitCode = 1;
    }
  }
}
