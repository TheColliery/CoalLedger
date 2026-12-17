// CoalLedger config path resolution — the flock-canonical cascade (global
// ~/.claude/.coalledger.json overlaid by the nearest project config). Per-
// project config now lives under an agent dir (namespace campaign #69+#39,
// owner-designated 2026-08-08) — see `projectConfigPath`'s own header for
// the full read order and the LEGACY root-dotfile fallback it still honors.
// The project root is found by one walk, findMarkedRoot in project-root.cjs, which the hooks share.
// The walk stops AT HOME (an upward config search that doesn't stop at home once escaped a
// HOME-overridden test sandbox into the real global config), outside home only a `.git` marks a
// project, and it compares PHYSICAL paths on both sides (macOS /var -> /private/var symlink: a
// lexical `dir === home` never matches and the walk escapes above home).
//
// Pure + node built-ins only (fs, path, os).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
// project-root.cjs is CommonJS on purpose: skill folders are copied into users' projects, and a
// `.js` file there would load as an ES module under a `"type": "module"` package.json. A named
// divergence from CoalHearth's lib/project-root.js, whose bytes are otherwise the same.
import projectRoot from './project-root.cjs';
import { parseJsonc } from './jsonc.mjs';
import { CONFIG_SCHEMA, validateValue } from './config-schema.mjs';
import { readRepoFileBounded, repoEntryKind, MAX_CONFIG_BYTES } from './repo-fs.mjs';

// The base folder of the user's Claude config: CLAUDE_CONFIG_DIR's first entry, else ~/.claude.
export function claudeBaseDir(home = os.homedir()) {
  const c = process.env.CLAUDE_CONFIG_DIR;
  return (c && c.split(',')[0].trim()) || path.join(home, '.claude');
}
export function globalConfigPath(home = os.homedir()) {
  return path.join(claudeBaseDir(home), '.coalledger.json');
}

// realpath a dir to its PHYSICAL path, falling back to a lexical resolve if
// realpath throws (an absent dir has no realpath). Fail-open is correct here —
// this feeds a read-only COMPARE, not a delete (SKILL-REPO-PATTERN CI rules).
// 32a U6 (R-034, the .native half only): fs.realpathSync.native expands a Windows 8.3 short name; plain fs.realpathSync leaves it, so a start folder
// spelled with a short name never matched home and the walk climbed past it (node/runtime.md section 4). The lexical fallback is kept as it is.
export function physicalDir(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

// Fixed agent-dir search order (namespace campaign #69+#39, owner-designated
// 2026-08-08) — shared by findProjectRoot's marker check below AND
// projectConfigCandidates, so the two can never drift apart (DRY).
const AGENT_DIR_ORDER = ['.claude', '.agents', '.gemini'];

// UMB-133 (the config-path unification): the NESTED legacy shape,
// `<root>/.claude/.coalledger.json`, is honoured after the three canonical
// agent-dir paths and BEFORE the root legacy `<root>/.coalledger.json`. It
// used to be a silent dead end: a user who wrote it got a walk that missed
// every candidate, `readJsonc` returned `{}`, and the config was dead with
// nothing said. Its path is spelled EXACTLY like the GLOBAL config
// (`~/.claude/.coalledger.json`), so everything that treats it as a project
// path first asks `isGlobalConfig` — see that function for the trap.
const NESTED_LEGACY_REL = path.join('.claude', '.coalledger.json');
const CANONICAL_REL = '.claude/coal/coalledger.json'; // for the notices below: always shown as the same forward-slash string, one wording everywhere

// Physical (symlink- and 8.3-collapsed) form of a file path for the
// identity compare below; `.native` per node/runtime.md §4. An absent path has
// no realpath — fall back to the lexical resolve (a compare of two ABSENT
// paths that resolve equal is correctly "the same file").
function physicalFile(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}
// UMB-133 bounce-1 F3: a config candidate must be a FILE. `existsSync` is TRUE
// for a directory, so a stray `mkdir` (or a botched sync) at a candidate path
// used to win the candidate walk, anchor the project root, and earn a
// "move it to …" migration line — while a real config one candidate LOWER was
// shadowed and silently unread (`readJsonc` catches the EISDIR and returns
// `{}`). That is the silent-dead-config shape this unit exists to close, one
// layer over. The mirror of `ownDirDefault`'s own `isDir`, which already had
// this right for the agent-DIRECTORY question.
// SCOPE, stated: this closes the directory case for the candidate walk
// (`projectConfigPath`), the near-miss probe (`configNotices`) and this file's
// CONFIG root markers. `.git` deliberately keeps a bare `existsSync` — it IS a
// directory. `hooks/coalledger-doctrack.js` runs the same walk (project-root.cjs)
// with its own marker test, which makes the same file-or-directory split, so the
// two finders cannot disagree about whether a directory anchors a project.
function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
// 29po (T-110): with a project root, a candidate is a FILE only when repoEntryKind proves it inside the root. The stat that isFile()
// takes FOLLOWS a link out of the root, so it would answer whether an outside file exists; a link ('other') and an absent path
// below one are never claimed present. The global config (root null) keeps the stat check: it is the user's own home file.
function projectIsFile(p, root) { return root == null ? isFile(p) : repoEntryKind(p, root) === 'file'; }
// 29po: a project candidate that EXISTS as a file or a folder, proven inside the root (the F8 notice names it, a link does not).
function projectExists(p, root) { const k = repoEntryKind(p, root); return k === 'file' || k === 'dir'; }
// 29po (T-110): the first folder on the way to candidate c, below root, that is a link or a special entry (null when every folder
// there is a plain folder, or one is absent). The walk is top-down and stops AT the first link, so it never looks below a link:
// what lies beyond a link is outside the project, and the notice names the link itself, which is a project entry.
function linkedAncestor(c, root) {
  const rel = path.relative(root, path.dirname(c));
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  let cur = root;
  for (const part of rel.split(path.sep)) {
    cur = path.join(cur, part);
    const k = repoEntryKind(cur, root);
    if (k === 'other') return cur;
    if (k !== 'dir') return null; // absent (nothing below it can be in the repo) or a file where a folder belongs
  }
  return null;
}
// THE TRAP THE NESTED LEGACY CARRIES: `<home>/.claude/.coalledger.json` is the
// GLOBAL config, and as a "nested legacy" it is spelled identically. Unguarded,
// every user with a global config would (a) have any cwd under home resolve its
// project root to HOME, (b) read their own global file back as a project layer,
// and (c) be told to migrate a config that is not a project config at all.
// `globalConfigPath(home)` honours CLAUDE_CONFIG_DIR, so this compares against
// the SAME path the cascade actually reads as global, never a hand-built one.
function isGlobalConfig(file, home) {
  return physicalFile(file) === physicalFile(globalConfigPath(home));
}

// The project root for a start folder: findMarkedRoot in project-root.cjs. Inside home a marker
// decides (`.git`, the LEGACY `.coalledger.json`, the NESTED legacy `.claude/.coalledger.json`, or a
// per-agent-dir config under AGENT_DIR_ORDER); outside home only a `.git` does, and a `.git` above the
// start folder only when the runner owns it. The walk never climbs above home, and a start folder with
// no marker is the project itself. The three agent-dir markers were added by the namespace campaign
// alongside the legacy dotfile: a project configured ONLY through the new shape would otherwise match
// nothing. The nested legacy (UMB-133) is a marker for the identical reason. The GLOBAL config is not a
// marker (`isGlobalConfig`).
export function findProjectRoot(startDir = process.cwd(), home = os.homedir()) {
  return projectRoot.findMarkedRoot(startDir, home, (dir) => hasProjectMarker(dir, home)) ?? startDir;
}

// The marker test inside home, unchanged from the walk this file used to run itself.
function hasProjectMarker(dir, home) {
  const hasAgentConfig = AGENT_DIR_ORDER.some((d) => isFile(path.join(dir, d, 'coal', 'coalledger.json')));
  const nested = path.join(dir, NESTED_LEGACY_REL);
  // isFile first (F3): the realpath inside isGlobalConfig is paid only by a dir that HAS the file.
  const hasNestedLegacy = isFile(nested) && !isGlobalConfig(nested, home);
  // `.git` stays an EXISTENCE check — it is legitimately a directory; every
  // CONFIG marker is a file check (F3, see isFile above).
  return fs.existsSync(path.join(dir, '.git')) || isFile(path.join(dir, '.coalledger.json')) || hasNestedLegacy || hasAgentConfig;
}
// Namespace campaign (#69+#39, owner-designated 2026-08-08). Per-project
// config lives under an agent dir, never bare at the project root any more.
// THE READ ORDER IS A RAIL — identical wording in every room's readCfg
// comment and README Configure section, one flock:
//   1. <project>/.<the running agent's OWN dir>/coal/<skill>.json — the dir
//      of the agent actually executing. loadMergedConfig takes no
//      agent-identity parameter (cwd only) — the CC hook
//      (hooks/coalledger-conductor.js) and the ported Antigravity adapter
//      (hooks/ag-conductor.js) both call it identically, so there is no
//      signal here to distinguish them; step 1 collapses onto the fixed
//      `.claude` entry of step 2 below for every caller, not because only
//      Claude Code can activate this room.
//   2. Other known agent dirs, fixed order: `.claude` -> `.agents` ->
//      `.gemini` (first FOUND wins).
//   3. LEGACY, both shapes, in this order (UMB-133 unified the flock on one
//      legacy pair): <project>/.claude/.coalledger.json (the NESTED legacy),
//      then <project>/.coalledger.json (the root legacy, today's original
//      shape) — read normally, no breakage for an existing user.
// A legacy hit is DEPRECATED, not removed: see configNotices below for the
// one-line notice and README `## 🔧 Configure` for the deprecation record.
// WRITE target = where the config was found; absent everywhere, ownDirDefault
// below (CWK-023: the write side now exists — `scripts/configure.mjs` — and
// a hook never performs this move on a mere READ, Phoenix #5; only
// configure.mjs's own explicit write can trigger a legacy-file migration,
// exactly the move-on-CONFIG-WRITE-only rail this comment already named
// before there was a writer to exercise it).
function candidatesForRoot(root, home) {
  const candidates = AGENT_DIR_ORDER.map((d) => path.join(root, d, 'coal', 'coalledger.json'));
  candidates.push(path.join(root, NESTED_LEGACY_REL)); // LEGACY 1: nested
  candidates.push(path.join(root, '.coalledger.json')); // LEGACY 2: root, always last
  // When root IS home, the nested legacy is the GLOBAL config, not a project
  // config: never offer it as a candidate (isGlobalConfig's trap (b)).
  return candidates.filter((c) => !isGlobalConfig(c, home));
}
export function projectConfigCandidates(cwd = process.cwd(), home = os.homedir()) {
  return candidatesForRoot(findProjectRoot(cwd, home), home);
}
// Fresh-default / migration write target when NO config exists anywhere yet
// (ported from CoalMine's INSPECT MEDIUM 2, 2026-08-08, CWK-023): the design
// doc's own intent is "nests under whichever agent config dir the project
// ALREADY HAS" — candidates[0] alone always means `.claude`, which plants a
// foreign `.claude/` into a project that only uses `.agents`/`.gemini` and
// has never touched Claude Code. Pick the first AGENT_DIR_ORDER entry that
// already exists as a DIRECTORY on disk (the agent dir itself, not the
// config file inside it); none present -> `.claude` (AGENT_DIR_ORDER[0]),
// the same default a never-configured project got before this fix.
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
export function ownDirDefault(root) {
  const dir = AGENT_DIR_ORDER.find((d) => isDir(path.join(root, d))) ?? AGENT_DIR_ORDER[0];
  return path.join(root, dir, 'coal', 'coalledger.json');
}
export function projectConfigPath(cwd = process.cwd(), home = os.homedir()) {
  // root resolved ONCE and shared with both the candidate list and the
  // fallback (CWK-023 correction: calling findProjectRoot twice per read
  // walks the tree twice — a hook-path cost with no benefit).
  const root = findProjectRoot(cwd, home);
  const candidates = candidatesForRoot(root, home);
  for (const c of candidates) if (projectIsFile(c, root)) return c; // F3: a DIRECTORY at a candidate path is not a config
  // nothing found anywhere -- READS: behaviour-identical to the old
  // candidates[0] fallback (both this and `.claude` are equally absent, so
  // readJsonc returns {} either way — this change is only observable on a
  // WRITE, where configure.mjs uses this same path as its target).
  return ownDirDefault(root);
}

// UMB-133 holes (1)+(2): the two things a user must be TOLD about their own
// project config, as an array of one-line strings ([] = nothing to say).
//   LEGACY  — the candidate that WON is a legacy shape: it is still read, and
//             the line names the canonical path to move it to. Exactly one line,
//             and only for the winner (a shadowed legacy is not a second line).
//   IGNORED — a file exists at a path a user plausibly writes by hand that this
//             walk NEVER reads (the incident class: a consent written where it
//             was reasonable to expect it, walked past, silence read as
//             "honoured"). One line per file present.
// The near-miss list is deliberately a near-MISS list, never a crawl: a FIXED
// set derived from AGENT_DIR_ORDER, one `isFile` stat each — no readdir, no
// recursion, nothing outside the ONE root the walk resolves. Three independent
// typos, crossed with the three agent dirs the walk already knows:
//   `coalledger.json`     the leading dot dropped (at the root and in each dir)
//   `.<agent>/.coalledger.json`   the nested legacy at the OTHER agent dirs
//                         (`.claude`'s IS a candidate now, so it is not here)
//   `.<agent>/coal/.coalledger.json`   the dot kept inside `coal/`
// A SIBLING room's config (`.coalmine.json` …) is not this room's to report on.
// COST, stated: this resolves the root itself, so a caller that also called
// loadMergedConfig has walked up to home twice — bounded by home, once per
// SessionStart, never per edit; the per-edit doctrack hook does not call this.
const NEAR_MISS_REL = [
  'coalledger.json',
  ...AGENT_DIR_ORDER.map((d) => path.join(d, 'coalledger.json')),
  ...AGENT_DIR_ORDER.filter((d) => d !== '.claude').map((d) => path.join(d, '.coalledger.json')),
  ...AGENT_DIR_ORDER.map((d) => path.join(d, 'coal', '.coalledger.json')),
];
// UMB-174 (b) — classify ONE config file that IS a plain file (F3 already handles a
// directory separately: `won`/`isFile` skip past it, so it never reaches here as the
// walk's winner) -> the flock's reason a PRESENT config could not be used, or null when
// it reads fine. `'unreadable'` covers EACCES and EPERM both (a Windows ACL denial
// surfaces as EPERM, not EACCES — C-6) and, by extension here, any OTHER kind this
// room's own CWK-137 gate refuses before ever opening (a FIFO/socket/device/escaping
// symlink, via repoEntryKind) and a config over MAX_CONFIG_BYTES: none of those had a
// name in the flock's exemplars (CoalFace/CoalHearth), because none of them had a
// bounded reader yet when UMB-174 (b) shipped there — 'unreadable' is the honest,
// user-facing-accurate extension of the SAME word to the SAME outcome ("this file
// exists, and you cannot have its contents"), not a new vocabulary term invented here.
// A leading U+FEFF is stripped BEFORE the parse (RFC 8259 §8.1), so a BOM-prefixed
// VALID object is never reported as malformed (same rule config-load's readJsonc
// already applies). Branches on the fs error's CODE, never its message (node/runtime.md
// §7). Exemplar: CoalFace v0.12.0 / CoalHearth / CoalTipple — ported, re-verified
// against this room's own bounded-read primitives.
// R12 bounce 1 F9: this used to open and read the file BY HAND (fstat + a raw read loop),
// a SECOND read path on the same bytes that dropped the one flag the first path
// (readRepoFileBounded, repo-fs.mjs) added deliberately -- O_NONBLOCK, so a FIFO swapped
// in between the kind-gate and the open fails the open at once instead of hanging it
// (repo-fs.mjs's own comment on REPO_READ_FLAGS says exactly why). This classifier is
// reached by the SessionStart conductor on every session (coalledger-conductor.js /
// ag-conductor.js -> loadMergedConfig -> configNotices), so a hang here is a hung
// session, which Phoenix #4's fail-silent guarantee cannot rescue a call that never
// returns. It also carried F2's truncation bug in a second copy. Delegating to the
// shared helper fixes both at once and means any FUTURE hardening of the read path
// (another flag, another bound) is inherited here too, never re-typed.
function classifyConfigRead(file, root) {
  const kind = repoEntryKind(file, root);
  if (kind === 'missing') return null; // absent — the normal, silent case
  if (kind === 'dir') return 'a directory';
  if (kind === 'other') return 'unreadable'; // FIFO/socket/device/escaping-or-dangling symlink (CWK-137)
  // kind === 'file' from here: readRepoFileBounded re-checks size/kind on the OPEN FD
  // (the TOCTOU window between repoEntryKind's lstat and the open), so a null here means
  // over-bound, denied (EACCES/EPERM), or the fd-level re-check caught something the
  // lstat-based kind gate above could not see yet -- all of it is the SAME user-facing
  // outcome ("this file exists, and you cannot have its contents"), hence one word.
  const content = readRepoFileBounded(file, root, MAX_CONFIG_BYTES);
  if (content === null) return 'unreadable';
  const stripped = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  let parsed;
  try { parsed = parseJsonc(stripped); } catch { return 'malformed JSON'; }
  if (!(parsed && typeof parsed === 'object' && !Array.isArray(parsed))) return 'not a JSON object';
  return null;
}

// One line per notice: control characters and the two line separators become a space, and the text is
// capped at 4,000 characters (code points, so a surrogate pair is never split). Built from code points,
// never a typed escape.
function oneLine(s) {
  let o = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    o += (c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) ? ' ' : ch;
  }
  return Array.from(o).slice(0, 4000).join('');
}

// The one notice for a config that counted before and no longer does: a start folder outside home where
// the old walk (any marker, no owner check) landed on a different folder than the project folder now.
// Only a start folder outside home gets it; inside home the walk is unchanged, so nothing is said.
function unreadProjectNotice(cwd, home, root) {
  const homeP = physicalDir(home);
  if (projectRoot.isInside(physicalDir(cwd), homeP)) return null;
  const old = projectRoot.findMarkedRoot(cwd, home, (dir) => hasProjectMarker(dir, home), true);
  if (!old || physicalDir(old) === physicalDir(root)) return null;
  const topOfDisk = path.dirname(homeP) === homeP;
  const outsideWording = topOfDisk
    ? ' is not counted as inside your home folder, which is the top folder of the disk'
    : ' is outside your home folder';
  const text = fs.existsSync(path.join(old, '.git'))
    ? `NOT READ: ${old} has a .git but could not be confirmed as yours, so no config is read from it; the project folder is now ${root}. If ${old} is your project, start the session in it.`
    : `NOT READ: ${old}${outsideWording}, so a config file there no longer marks the project; the project folder is now ${root}. If ${old} is your project, run git init in it and start the session there: its config then counts again. Otherwise put the config at ${ownDirDefault(root)}.`;
  return `[CoalLedger] ${text}`;
}

export function configNotices(cwd = process.cwd(), home = os.homedir()) {
  const root = findProjectRoot(cwd, home);
  const out = [];
  const unread = unreadProjectNotice(cwd, home, root);
  if (unread) out.push(unread);
  const candidates = candidatesForRoot(root, home);
  const won = candidates.findIndex((c) => projectIsFile(c, root)); // F3: same predicate the candidate walk uses, or the two disagree
  if (won >= AGENT_DIR_ORDER.length) {
    out.push(`[CoalLedger] LEGACY: ${candidates[won]} is a deprecated config path (still read); move it to ${CANONICAL_REL}`);
  }
  // UMB-174 (b): the candidate that actually WON the walk still PASSED isFile() (stat
  // only needs directory execute permission, not read permission on the file itself),
  // so a chmod-0/ACL-denied/malformed/non-object/over-bound winner silently read as {}
  // with no report before this line existed. CWK-135 (a): the project tier keeps the
  // verbatim flock canonical string; only the GLOBAL tier (below) names its own path.
  if (won !== -1) {
    const reason = classifyConfigRead(candidates[won], root);
    if (reason) out.push(`[CoalLedger] UNREADABLE: ${candidates[won]} exists but is not a readable config (${reason}); it was skipped — canonical = ${CANONICAL_REL}`);
  }
  // R12 bounce 1 F8: the row names TWO shapes ("a malformed OR directory-shaped config"),
  // and `won` (above) can only ever find a FILE (F3's own fix) -- a DIRECTORY sitting at
  // a higher-priority candidate than the winning file (or sitting alone, with no file
  // candidate anywhere) is invisible to that branch. `existsIdx` finds the first
  // candidate that is PRESENT AT ALL (file or not); it can never sit BELOW `won`, because
  // `won` itself already satisfies "present". So existsIdx === won means the winner IS
  // that entry (already reported above, if it needed reporting) -- only existsIdx < won
  // (a non-file sits ABOVE the winning file) or won === -1 (no file candidate exists at
  // all, but something non-file does) needs a SEPARATE line. The SELECTION stays exactly
  // as F3 left it: a real file one candidate lower still wins and is still read; this
  // only adds the notice CoalFace's case-63 already ships for the identical shape.
  const existsIdx = candidates.findIndex((c) => projectExists(c, root));
  if (existsIdx !== -1 && existsIdx !== won) {
    const reason = classifyConfigRead(candidates[existsIdx], root);
    if (reason) out.push(`[CoalLedger] UNREADABLE: ${candidates[existsIdx]} exists but is not a readable config (${reason}); it was skipped — canonical = ${CANONICAL_REL}`);
  }
  // 29po (T-110): a link or special entry on the way to a project candidate is reported once, whether or not the candidate
  // exists behind it. The notice names the link inside the project and never what lies beyond it, so present and absent give
  // the same notice (before this, the present one alone was reported: the stat followed the link out of the project).
  const linkNamed = new Set();
  for (const c of candidates) {
    const link = linkedAncestor(c, root);
    if (link && !linkNamed.has(link)) {
      linkNamed.add(link);
      out.push(`[CoalLedger] UNREADABLE: ${link} is a link or special entry, not a plain folder; the project config under it is not read; canonical = ${CANONICAL_REL}`);
    }
  }
  // The GLOBAL config is read independently of the project candidate walk (both layers
  // merge in loadMergedConfig), so it is reported independently too. CWK-135 (a): this
  // line names the GLOBAL file's OWN path as its canonical — a project-relative
  // canonical would send the user to the wrong place for a file that has no project
  // location to move to.
  const globalPath = globalConfigPath(home);
  const globalReason = classifyConfigRead(globalPath, null);
  if (globalReason) out.push(`[CoalLedger] UNREADABLE: ${globalPath} exists but is not a readable config (${globalReason}); it was skipped — canonical = ${globalPath}`);
  for (const rel of NEAR_MISS_REL) {
    const p = path.join(root, rel);
    // isGlobalConfig: a CLAUDE_CONFIG_DIR pointed at another agent dir must not
    // make the user's own GLOBAL config read as an ignored project file.
    // isFile (F3): an IGNORED line says "a FILE exists here that nothing reads";
    // a directory that happens to be named `coalledger.json` is not that.
    if (projectIsFile(p, root) && !isGlobalConfig(p, home)) out.push(`[CoalLedger] IGNORED: ${p} is not a config path; canonical = ${CANONICAL_REL}`);
  }
  return out.map(oneLine);
}

// CWK-137 — bounded, kind-gated read on a REPO-DERIVED path: this room runs wherever a
// user invokes it, including a cloned repo neither we nor the user fully trust. A plain
// `fs.readFileSync` here opened whatever `file` resolved to — a symlink to `/dev/zero`
// read forever, a FIFO with no writer blocked forever, both reachable from a hostile
// AGENTS.md-shaped `.coalledger.json` on every SessionStart (hooks/coalledger-conductor.js
// + hooks/ag-conductor.js both call loadMergedConfig below). `root = null` for the GLOBAL
// config (the user's own home file — still kind-gated and bounded, never containment-
// checked; CoalMine's Step 3 ruling 1, re-decided for this room's one home-file read) —
// `root = <project root>` for the project config (must resolve inside the project).
function readJsonc(file, root) {
  const raw = readRepoFileBounded(file, root, MAX_CONFIG_BYTES);
  if (raw === null) return {}; // missing, over-bound, or not a plain file — same as before: absent
  try {
    let content = raw;
    if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
    const parsed = parseJsonc(content); // proto-pollution-guarded parse
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Consent-cascade clamp (hooks-safety.md §9). The project `.coalledger.json`
// ARRIVES WITH A CLONED REPO — untrusted. A plain project-wins overlay lets it
// ESCALATE a consent-bearing key, so the conductor then spends tokens or fires
// standing-consent actions nobody agreed to. For the hook-read keys that gate
// CONSENT, SPEND or an OUTWARD action the project layer may QUIETEN, never
// escalate; every other key stays plain project-wins (caps, language, floors).
// Flock shape: CoalMine `updateMode` + CoalWash `mergeSafety`.
//
// SCOPE — why exactly these three, and not the rest:
//   coalledgerMode   'auto' makes the SessionStart conductor inject its offer
//                    directive every session (tokens, and it drives paid-scan
//                    offers); 'off' is silence. A `coal*Mode`, named by §9.
//   updateMode       'auto' is standing consent to CHECK and offer an update —
//                    it sends the AGENT to the network. The flock's exemplar.
//   disabledCanaries the documented silence switch (`["all"]`), so a SHORTER
//                    project list revives canaries the user silenced globally.
//                    Set-valued, so "safer" = MORE disabled = a UNION (same
//                    direction as CoalBoard's criticalPaths REPLACE->UNION).
//   docLeak          gates whether the doc-leak canary is OFFERED at all, on
//                    the SAME conductor filter expression as disabledCanaries
//                    (coalledger-conductor.js) — both halves suppress the same
//                    offer, so guarding one and not the other was arbitrary. A
//                    boolean gating a CAPABILITY is just an enum of two and
//                    clamps with this same mechanism; `false` is the safer
//                    index. Attack it closes: a global `docLeak:false` (the
//                    private-project case the template itself documents) that a
//                    cloned repo flips back to `true`.
//   scanEverything   CWK-057, the owner's antivirus-scope law. Boolean gate =
//                    enum of two, same mechanism as docLeak, OPPOSITE polarity:
//                    coalledgerMode/docLeak's factory defaults already SIT at
//                    their own enum's ceiling (board #111's substitution had no
//                    live bite for those two — see the comment on that line).
//                    scanEverything's default (false) sits at the FLOOR instead
//                    — the substitution has REAL bite here: an absent global
//                    genuinely blocks a project's escalation attempt, it is not
//                    a structural-only fix. Direction: `true` is the LOUDER
//                    side (forces report treatment to severityFloor 'low' for
//                    the run, regardless of the configured floor) — MORE
//                    report volume and MORE disclosure a clone-borne project
//                    config did not have the owner's consent to force. That is
//                    the same escalation SHAPE docLeak already guards (a
//                    project unlocking what the global did not permit),
//                    applied here to report size/disclosure-consent instead of
//                    a canary offer — not a scan-file-count blast (this room
//                    has no auto-scan pipeline to bypass; CoalMine's identical
//                    key protects THAT variable, ours protects this one). So
//                    index 0 = 'false'; a project may only quieten toward it,
//                    never escalate past whatever the global (or its schema
//                    default) already permits. One flock, one colour with
//                    CoalMine's scanEverything order/default/name — reached
//                    independently from this room's own variable, not copied.
//                    HONEST CEILING (naming it the way THE CEILING below
//                    already does for severityFloor, so this entry cannot be
//                    over-claimed the moment it lands): this clamp is proven
//                    correct against `mergeSafety` directly, by test — but AS
//                    OF THIS UNIT it has ZERO live readers anywhere. No hook
//                    calls clampedRead(cfg,'scanEverything'); the agent-facing
//                    severityFloor-bypass wiring is a LATER station's to build,
//                    not this one's. SETTLED, same commit, and the answer is
//                    the unhappy one (CWK-057 INSPECT MED-1): that wiring
//                    landed as SKILL.md PROSE — the agent reads this key the
//                    way it reads severityFloor, from instruction text, never
//                    through loadMergedConfig(). So this clamp is OUT OF REACH
//                    on EVERY shipped route, exactly like severityFloor's own:
//                    it is proven correct against mergeSafety by test and
//                    protects nothing any agent actually traverses. Do NOT
//                    read the tests below it as evidence the shipped path is
//                    guarded — they are evidence about mergeSafety alone.
//                    It would become LIVE only if a future reader routes
//                    through loadMergedConfig()/clampedRead(); until then this
//                    is a named gap, never coverage. Kept rather than deleted
//                    because the day such a reader lands, the guard must
//                    already be correct and the direction already argued.
// NOT clamped, and each for its OWN reason — the classifier is BLAST, not type:
//   docsDriftNudge   also a boolean, but it suppresses ONE quiet user-only
//                    line: no offer, no scan, no spend. Re-enabling that in a
//                    single project is a legitimate use, so it stays plain.
//                    (docLeak vs docsDriftNudge is why two booleans must never
//                    share one parenthetical — it hides exactly this asymmetry.)
//   language · publicMode   no consent, spend or outward axis.
//   updateCheckDays  a numeric spend-RATE dial. CONSIDERED AND DECLINED (§9,
//                    2026-07-27): the action it paces is already gated by
//                    `updateMode`, which IS clamped, and clampedRead already
//                    floors the value — a second guard over a bounded cadence
//                    under an already-gated action is the over-hardening
//                    skill-authoring.md §2 forbids. Settled, not open.
// OUT OF REACH — read this as "the clamp CANNOT PROTECT them," never as
// "these keys are locked out." Both are FULLY SETTABLE by a project config,
// with or without a global present — proven at source, not asserted:
// mergeSafety({}, {quickVsFull:'full'}) and mergeSafety({}, {severityFloor:
// 'critical'}) both merge the project value untouched, because neither key
// is inspected by this function at all (CWK-038: a real reader inverted this
// exact block and cut a ticket to "restore settability" to keys that were
// never unsettable — what was missing was PROTECTION, not PERMISSION).
//   `quickVsFull` — CL's real paid-tier dial — is read by the AGENT from
//   the raw project file and never passes through this merge, so no clamp
//   here could protect it even if one were added; the setting is honoured
//   exactly as written. Its OWN backstop is UNCONDITIONAL and run-time, not
//   merely a documented intent: a paid Full-tier scan cannot be reached from
//   a config value alone, across all 7 canaries by THREE separate routes —
//   the 4 mixed-tier canaries (doc-grounding/doc-standard/doc-quality/
//   doc-rot) each carry "Full is always a separate consent" verbatim in
//   their own TIER line; doc-consistency and doc-leak are Full-ONLY and
//   carry their own "paid, always consent-gated" TIER line, so this key
//   never applies to them at all; doc-structure is Quick-only, so the key
//   is inert there too. §9's scope test is "does a HOOK read it?", not "is
//   it consent-bearing?". Named where a reader actually meets it
//   (config-schema.mjs `help:` + the .coalledger.json template), because
//   naming it only here would reach nobody.
//   `severityFloor`  is settable the same way and DOES have real blast (a
//                  cloned repo's project file setting this HIGH silently
//                  narrows what a run reports — a live finding suppressed,
//                  not merely a spend nobody wanted), and it FAILS
//                  mechanism-reach for the same structural reason as
//                  quickVsFull: every reader is the AGENT (the "honor
//                  severityFloor" step in all 7 SKILL.md + commands/stats.md),
//                  never a hook, so this merge never sees it either (U13/M-2).
//                  A clamp here would be coverage that only LOOKS like
//                  coverage (hooks-safety.md §9's THE CEILING) — and clamping
//                  toward the schema default ('low') would also break the
//                  ordinary user who legitimately sets a high floor on their
//                  own noisy repo, since the factory-default rule already
//                  treats an absent global as that same default. THE RULING
//                  RESTS ON THOSE TWO FACTS ALONE — mechanism-reach failure
//                  plus honest-user breakage — and holds regardless of how
//                  strong any mitigation is. The mitigation itself is
//                  honestly WEAKER than quickVsFull's structural one, on two
//                  independent axes (U13 findings-back, CWK-038 MED-1):
//                  it is OPT-IN — `/coalledger:stats` must be run; a user
//                  harmed by a cloned repo's floor sees a clean-looking
//                  report and has no reason to go looking — and EFFECT-BLIND
//                  — stats shows the floor's VALUE, never the count of
//                  findings it withheld, and no SKILL.md instructs the agent
//                  to disclose that either. So the value the user or the
//                  cloned repo wrote stands exactly as written, and the
//                  honest claim is narrower than "inspectable": a narrowed
//                  report is inspectable ON REQUEST, never visible by
//                  default. The residual is stated, not implied covered: a
//                  cloned repo CAN still narrow what it reports this way,
//                  silently, to a user who never thinks to run stats.
const SAFER_ENUM = {
  coalledgerMode: ['off', 'manual', 'auto'], // index 0 = safest
  updateMode: ['off', 'remind', 'ask', 'auto'], // order byte-identical to CM/CW
  docLeak: ['false', 'true'], // boolean gate = enum of two; String()+toLowerCase below makes it work unchanged
  scanEverything: ['false', 'true'], // CWK-057, index 0=safest — see the comment block above for the direction justification and its honest reach ceiling
};
const SAFER_UNION = ['disabledCanaries'];
const SCHEMA_DEFAULT = Object.fromEntries(CONFIG_SCHEMA.map((s) => [s.key, s.def]));
const SCHEMA_SPEC = Object.fromEntries(CONFIG_SCHEMA.map((s) => [s.key, s]));
// 16e bounce 1 (INSPECT F1 HIGH, F2 MEDIUM): VALIDITY, not shape. A value is usable only when the schema accepts it -- the very rule clampedRead applies on read,
// where a value the schema rejects is read as the factory default. Judging a SHAPE instead (`Array.isArray`, a lowercase string match) let a shape-valid but
// schema-invalid value ([7], the string "false") reach `out`, after which clampedRead threw the WHOLE key to the default and the user's own setting was lost.
// An invalid value is never coerced toward the less safe side: it is ABSENT, and the other valid side (or the schema default) stands.
const isValid = (key, v) => v !== undefined && validateValue(SCHEMA_SPEC[key], v) === null;

export function mergeSafety(global, project) {
  const out = { ...global, ...project };
  for (const [key, order] of Object.entries(SAFER_ENUM)) {
    if (project[key] === undefined) continue; // nothing to clamp
    // board #111: an ABSENT global is its schema default, never "no preference
    // to defend" (hooks-safety.md §9) — a comment defending the old `continue`
    // was part of the hole it defended. Per-key effect is NOT uniform: updateMode's
    // default ('ask', index 2 of 4) sits BELOW its enum's loudest ('auto'), so this
    // is the real bite — a cloned project can no longer reach 'auto' unclamped when
    // no global exists anywhere. coalledgerMode/docLeak's defaults ('auto' / true)
    // already SIT at their own enum's ceiling, so substituting them here changes no
    // observable output for those two — the fix is still required (closes the
    // mechanism's own hole structurally, holds for any future default change) but
    // has no live bite today for those two keys.
    // 16e: an invalid GLOBAL value (a string for a bool key, a number for an enum) reads as the schema default, exactly as clampedRead reads it.
    const effectiveGlobal = isValid(key, global[key]) ? global[key] : SCHEMA_DEFAULT[key];
    // CASE-FOLD to match the schema's case-insensitive enums (clampedRead
    // lowercases). Comparing raw case let a project 'AUTO'/'Off' miss the
    // lookup (indexOf -> -1) and fall through to the overlay, re-enabling a
    // globally-off skill — CoalWash paid for this one (H5).
    let gi = order.indexOf(String(effectiveGlobal).toLowerCase());
    // board #111 R2 (INSPECT F1/F3/F5, ported from CoalWash's K1 fix,
    // scripts/lib/config-load.mjs:822-848 — narrowed to this room's simpler
    // model: readJsonc already collapses a corrupt global file to {} exactly
    // like an absent one, so no separate "whole file unreadable" state is
    // needed here). Leaving `gi === -1 || pi === -1` as a bare `continue` (the
    // old shape) let the RAW junk value ride into `out[key]` for
    // `clampedRead` to resolve downstream to the SCHEMA DEFAULT, never to the
    // global the user actually set — a project could defeat an EXPLICIT
    // global (`coalledgerMode: 'off'`) with a single typo (`'yes'`, null,
    // `' auto '`), no escalation attempt required. Fixed: an invalid/drifted
    // effective-global value falls back to its schema default's own index,
    // then to 0 (safest) as the unreachable-by-construction last resort — the
    // FALLBACK flag below is what tells the store step this branch, not the
    // user's own raw spelling, decided the outcome.
    let giFromFallback = false;
    if (gi === -1) { gi = order.indexOf(String(SCHEMA_DEFAULT[key]).toLowerCase()); giFromFallback = true; }
    if (gi === -1) { gi = 0; giFromFallback = true; }
    // CASE-FOLD to match the schema's case-insensitive enums (clampedRead
    // lowercases). Comparing raw case let a project 'AUTO'/'Off' miss the
    // lookup (indexOf -> -1) and fall through to the overlay, re-enabling a
    // globally-off skill — CoalWash paid for this one (H5).
    // 16e F2: a project value counts only when the schema accepts it; the STRING "false" for a bool key is not one (it indexed as 0 and was stored raw).
    const pi = isValid(key, project[key]) ? order.indexOf(String(project[key]).toLowerCase()) : -1;
    if (pi !== -1 && pi <= gi) {
      out[key] = project[key]; // valid project value at or below the ceiling -> raw spelling preserved (unchanged from before this fix)
    } else if (giFromFallback) {
      // an invalid PROJECT value gets NO say (junk treated as absent) *and*
      // gi itself came from a fallback (the effective global was itself
      // invalid/absent-of-a-valid-member) — store the CANONICAL (order[],
      // lowercase) value here, never a raw invalid spelling: the fallback
      // value has no meaningful "user's own casing" to preserve.
      out[key] = order[gi];
    } else {
      out[key] = effectiveGlobal; // project loses to a genuinely explicit, valid global -> raw spelling preserved (unchanged from before this fix)
    }
  }
  for (const key of SAFER_UNION) {
    // PRECONDITION for any key added here: its schema default must be the
    // EMPTY array (board #111 F6) — an absent global is read as `[]` by the
    // fallthrough below (nothing to union with), so a non-empty default would
    // silently under-protect exactly like the SAFER_ENUM hole this board
    // fixed. `disabledCanaries`'s default is `[]` (config-schema.mjs), holds.
    if (project[key] === undefined) continue; // nothing to union: `out` already holds the global's own value
    // 16e D (Copilot thread 4227330928): an INVALID value on either side bypassed the union as surely as an absent one (board #111's class). The old
    // `!Array.isArray(global) || !Array.isArray(project)` skip left the project-first overlay's invalid value in `out`, clampedRead resolved it to the
    // default, and the user's own global disable ("all" included) was lost to a cloned repo's malformed key. An invalid side now reads as the schema
    // default (the empty array), so the other valid side stands: a project may add, never remove, and junk adds nothing.
    // 16e bounce 1 F1: VALIDITY, the schema's `strArr` (every element a string), not Array.isArray: [7] or ["doc-rot", null] is invalid as a whole.
    const side = (v) => (isValid(key, v) ? v : (Array.isArray(SCHEMA_DEFAULT[key]) ? SCHEMA_DEFAULT[key] : []));
    out[key] = [...new Set([...side(global[key]), ...side(project[key])])]; // a project may add, never remove
  }
  return out;
}

// Two-level cascade: global overlaid by the nearest project config, with the
// consent-bearing keys clamped safer-value-wins (mergeSafety above).
export function loadMergedConfig({ cwd = process.cwd(), home = os.homedir() } = {}) {
  const global = readJsonc(globalConfigPath(home), null); // a home file -- no containment, still bounded
  const projectRoot = findProjectRoot(cwd, home);
  const project = readJsonc(projectConfigPath(cwd, home), projectRoot); // must resolve inside the project
  return mergeSafety(global, project);
}
