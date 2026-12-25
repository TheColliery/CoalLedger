// T-21 (order 29z): doc-standard's repository-scope pass, keyed on the OpenSSF Best Practices passing criteria.
//
// Four criteria, answered by six check ids: license-missing, contributing-missing, vuln-report-missing and
// securitytxt-expired (CONFIRMED: deterministic file facts) · release-notes-raw-log and release-notes-unreadable
// (SUSPECTED: a shape read off text, or a file the read bound would not let us judge). Each finding carries the bare
// id of the passing criterion it answers (`criterion`). Severity is the caller's call, never this engine's.
//
// Name matching is case-insensitive over readdir names: a naming convention GitHub also applies, not filesystem
// identity. A named entry counts only as a plain file, so a link that leaves the root never satisfies a criterion.
// Zero-dep (Phoenix #2): node built-ins plus this folder's repo-fs.mjs (kind-gated, bounded reads).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoEntryKind, readRepoFileBounded, readRepoFileWithIdentity, readRunList, runListLine, listPathCli, selfCommand, MAX_DOC_BYTES } from './repo-fs.mjs';

// The criterion ids the engine can emit; the test checks each one against the CoalGob checklist's headings.
export const CRITERIA = ['license_location', 'contribution', 'vulnerability_report_process', 'release_notes'];

// A licence file, or one licence per file (LICENSE-MIT, LICENCE-APACHE.txt): a naming convention GitHub also applies,
// not filesystem identity.
const LICENSE_RE = /^(LICENSE|LICENCE|COPYING)(\.md|\.rst|\.txt)?$|^(LICENSE|LICENCE)-.+$/i;
const CONTRIBUTING_RE = /^CONTRIBUTING(\.md|\.rst|\.txt)?$/i;
const SECURITY_RE = /^SECURITY(\.md|\.rst|\.txt)?$/i;
const SECURITY_TXT_RE = /^security\.txt$/i;
const RELEASE_NOTES_RE = /^(CHANGELOG|HISTORY|NEWS|RELEASES)(\.md|\.rst|\.txt)?$/i;
// Where a project's policy and contribution files may sit: the root, docs/ and .github/.
const PLACES = ['', 'docs', '.github'];

// The plain files under `dir` whose names match. A project with no such folder has none. 29mh (T-22): a name that is a FILE
// (ENOTDIR on readdir) is the same answer, a folder that is not there, not a crash.
function presentIn(root, dir, re) {
  let names;
  try { names = fs.readdirSync(path.join(root, dir)); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []; throw e; }
  return names.filter((n) => re.test(n) && repoEntryKind(path.join(root, dir, n), root) === 'file').map((n) => path.join(dir, n));
}

// True when the text holds a CR, LF, U+2028 or U+2029: the characters the match this replaced never matched with `.`.
function hasLineBreakChar(text) {
  for (let k = 0; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 13 || c === 10 || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

// The value of one Expires line: the text after the field name, trimmed. A prefix test and a trim, not a backtracking match
// (the match this replaced was quadratic over a long run of spaces). An empty value, or one holding a line break, is no value.
const EXPIRES_PREFIX_RE = /^expires:/i;
function expiresValueOf(line) {
  if (!EXPIRES_PREFIX_RE.test(line)) return null;
  const value = line.slice('Expires:'.length).trim();
  if (value === '' || hasLineBreakChar(value)) return null;
  return value;
}

// T-63: the dedupe key of a release-notes file, taken from the descriptor the text was read through (readRepoFileWithIdentity),
// never from a stat of the name in an earlier step. Two names of one file (a hard link) share a device and an inode. Where the
// volume reports no inode the realpath is the key, and a hard link is not caught there (the fallback this pass always had).
// 29mh (T-67): the identity is bigint (readRepoFileWithIdentity), so the key is exact and the inode-0 test is against 0n.
function identityKey(identity, abs) {
  if (identity.ino !== 0n) return `ino:${identity.dev}:${identity.ino}`;
  try {
    return `path:${fs.realpathSync.native(abs)}`;
  } catch {
    return null;
  }
}

// 29mh (T-68): the dedupe key of a file the bounded read refused, from a stat of the name (the same key shape as identityKey).
// Null when the name cannot be stat'ed at all: the caller then reports it, as it always did.
function unreadableKey(abs) {
  try {
    const st = fs.statSync(abs, { bigint: true });
    return st.ino !== 0n ? `ino:${st.dev}:${st.ino}` : `path:${fs.realpathSync.native(abs)}`;
  } catch {
    return null;
  }
}

// T-63: the wording of a release-notes-unreadable finding when the one read returns nothing. The two meanings the old two-step
// form gave are kept: a name that cannot be stat'ed at all (its identity could not be read), and a file that was there but
// could not be read as a plain file under the bound (over it, not a plain file, or unreadable). This only words the finding;
// both are SUSPECTED and fail closed, so no decision is taken from the name here.
function unreadableReason(abs, rel) {
  try {
    fs.statSync(abs);
  } catch {
    return `${rel} could not be identified, so it is not judged (fail closed)`;
  }
  return `${rel} could not be read under the ${MAX_DOC_BYTES / 1048576} MB bound (over it, or unreadable), so its shape is not judged`;
}

// security.txt: its Expires field. RFC 9116 section 2.5.5 makes Expires REQUIRED. Returns { ms } or { reason }.
function expiresOf(text) {
  if (text === null) return { reason: 'the file could not be read as a plain bounded file' };
  const lines = text.split(/\r?\n/).map(expiresValueOf).filter((v) => v !== null);
  if (lines.length > 1) return { reason: 'Expires appears more than once (RFC 9116 section 2.5.5)' };
  if (!lines.length) return { reason: 'no Expires field (RFC 9116 section 2.5.5 requires one)' };
  // shortcut: Date.parse accepts more than RFC 3339, so a lax date reads as valid; tighten to the RFC 3339 grammar if a field report shows one.
  const ms = Date.parse(lines[0]);
  if (Number.isNaN(ms)) return { reason: `Expires is not a date: ${JSON.stringify(lines[0])}` };
  return { ms };
}

// Raw `git log` output in a release-notes file. Two shapes only, and the first matching line is reported.
// shortcut: two git-log shapes only (default and --oneline); a custom --format log is not seen, widen if a field report shows one.
const COMMIT_RE = /^commit [0-9a-f]{40}\b/;
const ONELINE_RE = /^[-*]?\s*[0-9a-f]{7,40}\s+\S/;
function rawLogLine(lines) {
  let firstCommit = -1;
  let firstRun = -1;
  let run = 0;
  for (let i = 0; i < lines.length; i++) {
    if (firstCommit < 0 && COMMIT_RE.test(lines[i]) && lines.slice(i + 1, i + 3).some((l) => l.startsWith('Author:'))) firstCommit = i;
    const hit = lines[i].trim() !== '' && ONELINE_RE.test(lines[i]);
    run = hit ? run + 1 : 0;
    if (run === 5 && firstRun < 0) firstRun = i - 4; // linear: one pass, never a re-scan from each line
  }
  const found = [firstCommit, firstRun].filter((x) => x >= 0);
  return found.length ? Math.min(...found) : -1;
}

// `root` is used as given; `nowMs` is the clock the Expires check compares against (the CLI passes --now or the time now).
export function checkRepository(root, nowMs) {
  const out = [];

  // REUSE keeps licence texts in LICENSES/: a folder holding at least one plain file is a licence.
  if (presentIn(root, '', LICENSE_RE).length === 0 && presentIn(root, 'LICENSES', /./).length === 0) {
    out.push({ check: 'license-missing', criterion: 'license_location', verdict: 'CONFIRMED',
      reason: 'no licence at the root: a LICENSE, LICENCE or COPYING file (.md, .rst or .txt, or bare), a LICENSE-<name> file, or a LICENSES/ folder holding a file' });
  }

  if (PLACES.every((dir) => presentIn(root, dir, CONTRIBUTING_RE).length === 0)) {
    out.push({ check: 'contributing-missing', criterion: 'contribution', verdict: 'CONFIRMED',
      reason: 'no CONTRIBUTING file at the root, in docs/ or in .github/' });
  }

  // security.txt: a valid one (an Expires still in the future) is a vulnerability process on its own.
  const stxt = presentIn(root, '.well-known', SECURITY_TXT_RE);
  let stxtExpiry = null;
  if (stxt.length) {
    const text = readRepoFileBounded(path.join(root, stxt[0]), root, MAX_DOC_BYTES);
    stxtExpiry = expiresOf(text);
  }
  const stxtValid = stxtExpiry !== null && stxtExpiry.ms !== undefined && stxtExpiry.ms > nowMs;
  const hasSecurityMd = PLACES.some((dir) => presentIn(root, dir, SECURITY_RE).length > 0);
  if (!hasSecurityMd && !stxtValid) {
    out.push({ check: 'vuln-report-missing', criterion: 'vulnerability_report_process', verdict: 'CONFIRMED',
      reason: 'no SECURITY file at the root, in docs/ or in .github/, and no valid .well-known/security.txt' });
  }
  // Reported even beside a SECURITY.md: the file is there, and its Expires says it has lapsed.
  if (stxt.length && !stxtValid) {
    const why = stxtExpiry.reason ?? `Expires ${new Date(stxtExpiry.ms).toISOString()} is not after the check time`;
    out.push({ check: 'securitytxt-expired', criterion: 'vulnerability_report_process', verdict: 'CONFIRMED',
      file: stxt[0], reason: `.well-known/security.txt: ${why}` });
  }

  // This pass judges the shape of a release-notes file that exists; a project with none is not checked here. The
  // criterion's own N/A is narrower (software that is not reused AND is delivered continuously), and this pass does not decide it.
  // One file under two names is judged once. An identity that cannot be read is a finding, never a silent skip.
  // T-63: each name is read ONCE, through one descriptor: the text and the identity it is judged under come from the same
  // open, so the dedupe key is the identity of the bytes this pass judges. A duplicate name is read too (bounded, and cheap
  // next to the fault it removes) and is then skipped on the key.
  const judged = new Set();
  for (const dir of PLACES) {
    for (const rel of presentIn(root, dir, RELEASE_NOTES_RE)) {
      const abs = path.join(root, rel);
      const got = readRepoFileWithIdentity(abs, root, MAX_DOC_BYTES);
      if (got === null) {
        // 29mh (T-68): an unreadable file is still one file under however many names; its identity comes from a stat, so the
        // second name of an over-bound file is skipped, not reported again.
        const key = unreadableKey(abs);
        if (key !== null && judged.has(key)) continue;
        if (key !== null) judged.add(key);
        out.push({ check: 'release-notes-unreadable', criterion: 'release_notes', verdict: 'SUSPECTED', file: rel,
          reason: unreadableReason(abs, rel) });
        continue;
      }
      const id = identityKey(got.identity, abs);
      if (id === null) {
        out.push({ check: 'release-notes-unreadable', criterion: 'release_notes', verdict: 'SUSPECTED', file: rel,
          reason: `${rel} could not be identified, so it is not judged (fail closed)` });
        continue;
      }
      if (judged.has(id)) continue;
      judged.add(id);
      const at = rawLogLine(got.text.split(/\r?\n/));
      if (at >= 0) {
        out.push({ check: 'release-notes-raw-log', criterion: 'release_notes', verdict: 'SUSPECTED',
          file: rel, line: at + 1, reason: `${rel} reads as raw git log output, not release notes` });
      }
    }
  }
  return out;
}

function isMainModule(url) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync.native(fileURLToPath(url)) === fs.realpathSync.native(process.argv[1]);
  } catch {
    return false;
  }
}

// 29mh (T-25): true when the path is an existing folder; a missing path, a file or an unreadable name is not.
function isFolderPath(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

// CLI: node repo-standard.mjs --root=<project root> [--json] [--now=<ISO>]
// Exit 0 whenever the run completed, findings included; exit 2 on a usage error. Never process.exit().
function readListOrReport() {
  try { return readRunList(); } catch (e) { console.error(e.message); process.exitCode = 2; return null; }
}

if (isMainModule(import.meta.url) && !listPathCli()) {
  const args = process.argv.slice(2);
  const rootArg = args.find((a) => a.startsWith('--root='));
  const nowArg = args.find((a) => a.startsWith('--now='));
  const nowMs = nowArg ? Date.parse(nowArg.slice('--now='.length)) : Date.now();
  const listed = args.includes('--list');
  const runList = listed ? readListOrReport() : null;
  // 29mh (T-25): the root is resolved once, literally (the 29w class), and must name a folder before any verdict is given.
  const givenRoot = path.resolve(listed ? (runList ? runList.root : '') : (rootArg ? rootArg.slice('--root='.length) : ''));
  if (listed && rootArg) {
    console.error('usage: --list and --root=<dir> are two ways to give the root; use one');
    process.exitCode = 2;
  } else if (listed && runList === null) {
    // the refusal is printed and the exit code is 2
  } else if (!listed && (!rootArg || rootArg.length === '--root='.length)) {
    console.error(`usage: ${selfCommand(import.meta.url)} (--list | --root=<project root>) [--json] [--now=<ISO>]`);
    process.exitCode = 2;
  } else if (Number.isNaN(nowMs)) {
    console.error(`usage: --now must be an ISO date (got ${JSON.stringify(nowArg)})`);
    process.exitCode = 2;
  } else if (!isFolderPath(givenRoot)) {
    console.error(`usage: --root must name a folder (got ${JSON.stringify(givenRoot)})`);
    process.exitCode = 2;
  } else {
    const root = givenRoot; // used literally, never realpathed (the 29w class)
    const findings = checkRepository(root, nowMs);
    if (args.includes('--json')) {
      const body = listed ? { findings, runList: { root: runList.root, docs: runList.docs.length } } : { findings };
      console.log(JSON.stringify(body, null, 2));
    } else {
      if (listed) console.log(runListLine(runList));
      for (const f of findings) {
        console.log(`${f.verdict} ${JSON.stringify(f.check)} ${JSON.stringify(f.criterion)} ${JSON.stringify(f.reason)}`
          + ` file=${JSON.stringify(f.file ?? null)} line=${JSON.stringify(f.line ?? null)}`);
      }
      console.log(`${findings.length} finding(s)`);
    }
  }
}
