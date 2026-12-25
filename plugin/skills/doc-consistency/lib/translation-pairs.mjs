// T-20 (order 29z): doc-consistency's mechanical layer for DECLARED translation pairs.
//
// The pairing is declared in the config (`translationPairs`, "source=counterpart"), never guessed. For each pair the
// engine answers one question with a file fact and the repository's record: is the counterpart missing, or was it
// last committed before its source? Dates come from git's committer record, never from mtime (a checkout or a copy
// resets mtime). Every finding is SUSPECTED: which side is the true one is a judgment this engine never makes.
//
// The engine never asks git anything inside the project. It reads the head commit's id itself (repo-fs.mjs's gated
// reader), then asks git from an EMPTY repository of its own in the temp folder that only borrows the project's
// objects through an alternates file. Whatever it cannot read exactly it refuses, and a refused date is undated.
//
// Zero-dep (Phoenix #2): node built-ins plus this folder's repo-fs.mjs (kind-gated file reads), git-env.mjs
// (the git spawn's environment) and the config cascade (config-load.mjs, config-schema.mjs, jsonc.mjs). All of them ride
// beside this file in the skill copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { repoEntryKind, readRunList, runListLine, listPathCli, readRepoFileOutcome, MAX_DOC_BYTES } from './repo-fs.mjs';
import { gitEnv } from './git-env.mjs';
import { loadMergedConfig } from './config-load.mjs';
import { clampedRead } from './config-schema.mjs';

const ruleText = (raw) => `translationPairs ${JSON.stringify(raw)}`;

// The reasons a date can be refused, one per cause. Each names what the reader can do next.
const NO_GIT = 'undated: git is not installed';
const NOT_A_REPO = 'undated: not a git repository, or git could not read it';
const PROJECT_REFUSED = "undated: this check cannot read this project's history (for example a linked worktree, a submodule or a shallow clone); compare the two files by hand";
const OWN_REPO_FAILED = 'undated: this check could not set up its own repository to read the history from';
const NO_COMMIT = 'no commit records this file (untracked or never committed)';
const HEX40 = /^[0-9a-f]{40}$/;

// Parse one "source=counterpart" declaration, split on the FIRST "=". A malformed pair is never read.
export function parsePair(raw) {
  const i = raw.indexOf('=');
  if (i < 0) return { invalid: 'no "=" between the two paths' };
  const source = raw.slice(0, i);
  const counterpart = raw.slice(i + 1);
  for (const side of [source, counterpart]) {
    if (!side) return { invalid: 'an empty side' };
    if (side.includes('\\')) return { invalid: 'a backslash (use forward slashes)' };
    if (path.posix.isAbsolute(side) || /^[A-Za-z]:/.test(side)) return { invalid: 'an absolute path' };
    if (side.split('/').includes('..')) return { invalid: 'a ".." segment leaves the root' };
  }
  return { source, counterpart };
}

// True when `p` is `root` itself or lies under it (path.relative containment; no string-prefix test).
function insideRoot(p, root) {
  const rel = path.relative(root, p);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// The git executable, found on PATH by an absolute entry only. A candidate inside the project (the candidate's own
// path or its real path, against the root as given and the root's real path) is never used. Null when nothing usable is found, and git is never started by a bare name.
export function findGit(root, env = process.env) {
  const rootGiven = path.resolve(root);
  let rootReal;
  try { rootReal = fs.realpathSync.native(rootGiven); } catch { return null; }
  const win = process.platform === 'win32';
  for (let dir of (env.PATH || '').split(path.delimiter).filter(Boolean)) {
    if (win) {
      if (dir.length >= 2 && dir.startsWith('"') && dir.endsWith('"')) dir = dir.slice(1, -1);
      if (!/^[A-Za-z]:[\\/]/.test(dir)) continue;
    } else if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, win ? 'git.exe' : 'git');
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      if (!win) fs.accessSync(candidate, fs.constants.X_OK);
      const real = fs.realpathSync.native(candidate);
      if ([candidate, real].some((p) => insideRoot(p, rootGiven) || insideRoot(p, rootReal))) continue;
      return candidate;
    } catch {
      // not usable here: the next PATH entry
    }
  }
  return null;
}

// A branch name the reader accepts: no backslash, colon, whitespace or control character, no "..", no empty part,
// no part that starts with a dot.
function branchNameOk(name) {
  if (name === '' || /[\\:\s\x00-\x1f\x7f]/.test(name) || name.includes('..')) return false;
  return name.split('/').every((part) => part !== '' && !part.startsWith('.'));
}

// The head commit's full id, read by this engine itself. { id } or { reason } (always undated).
// The layout it refuses: a `.git` that is not a folder, a shallow or grafted clone (commondir, shallow, alternates),
// a HEAD or ref that is not exactly 40 lower-case hex, and a branch name it cannot check.
function headId(root) {
  const gitDir = path.join(root, '.git');
  const kind = repoEntryKind(gitDir, root);
  if (kind === 'missing') return { reason: NOT_A_REPO };
  if (kind !== 'dir') return { reason: PROJECT_REFUSED };
  for (const rel of ['commondir', 'shallow', 'objects/info/alternates']) {
    try {
      fs.lstatSync(path.join(gitDir, rel));
      return { reason: PROJECT_REFUSED };
    } catch (e) {
      if (e.code !== 'ENOENT') return { reason: PROJECT_REFUSED };
    }
  }
  if (repoEntryKind(path.join(gitDir, 'objects'), root) !== 'dir') return { reason: PROJECT_REFUSED };
  const head = readRepoFileOutcome(path.join(gitDir, 'HEAD'), root, 4096);
  if (head.status !== 'ok') return { reason: PROJECT_REFUSED };
  const line = head.text.replace(/\r?\n$/, '');
  if (HEX40.test(line)) return { id: line };
  const m = /^ref: refs\/heads\/(.*)$/.exec(line);
  if (!m || !branchNameOk(m[1])) return { reason: PROJECT_REFUSED };
  const loose = readRepoFileOutcome(path.join(gitDir, 'refs', 'heads', ...m[1].split('/')), root, 4096);
  if (loose.status === 'ok') {
    const value = loose.text.trim();
    return HEX40.test(value) ? { id: value } : { reason: PROJECT_REFUSED };
  }
  if (loose.status !== 'absent') return { reason: PROJECT_REFUSED };
  const packed = readRepoFileOutcome(path.join(gitDir, 'packed-refs'), root, MAX_DOC_BYTES);
  if (packed.status !== 'ok') return { reason: PROJECT_REFUSED };
  const want = `refs/heads/${m[1]}`;
  for (const raw of packed.text.split('\n')) {
    const row = raw.replace(/\r$/, '');
    if (row.length === 41 + want.length && row[40] === ' ' && row.slice(41) === want && HEX40.test(row.slice(0, 40))) {
      return { id: row.slice(0, 40) };
    }
  }
  return { reason: PROJECT_REFUSED };
}

// The engine's own empty repository, borrowing the project's objects through alternates. Null when it cannot be made.
function makeOwnRepo(root) {
  const absolute = path.resolve(root);
  if (/[\r\n]/.test(absolute)) return null;
  const objects = path.join(absolute, '.git', 'objects').split(path.sep).join('/');
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coalledger-git-'));
  } catch {
    return null;
  }
  try {
    fs.writeFileSync(path.join(dir, 'HEAD'), 'ref: refs/heads/none\n');
    fs.writeFileSync(path.join(dir, 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = true\n');
    fs.mkdirSync(path.join(dir, 'refs'));
    fs.mkdirSync(path.join(dir, 'objects', 'info'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'objects', 'info', 'alternates'), `${objects}\n`);
    return dir;
  } catch {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a leftover in the temp folder is no reason to lose the findings */ }
    return null;
  }
}

// The dates for one checkTranslationPairs call. Git is found, the head read and the own repository made at most once,
// and only when a pair needs a date. dispose() removes the own repository and only that path.
function makeDating(root) {
  let prepared = null;
  let own = null;
  return {
    dated(rel) {
      if (!prepared) {
        const git = findGit(root);
        if (!git) prepared = { reason: NO_GIT };
        else {
          const h = headId(root);
          prepared = h.id ? { git, id: h.id } : { reason: h.reason };
        }
      }
      if (prepared.reason) return { reason: prepared.reason };
      if (!own) {
        own = makeOwnRepo(root);
        if (!own) return { reason: OWN_REPO_FAILED };
      }
      try {
        const out = execFileSync(prepared.git, ['--git-dir=.', 'log', '-1', '--no-show-signature', '--format=%cI', prepared.id, '--', rel], {
          cwd: own, env: { ...gitEnv(path.dirname(own)), GIT_NO_LAZY_FETCH: '1' }, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        return out ? { date: out } : { reason: NO_COMMIT };
      } catch {
        return { reason: PROJECT_REFUSED };
      }
    },
    dispose() {
      if (own) {
        try { fs.rmSync(own, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a leftover in the temp folder is no reason to lose the findings */ }
        own = null;
      }
    },
  };
}

// T-23 (29qx): the reason names the kind repoEntryKind returned. 'missing' says missing, 'dir' says a folder, and 'other' (a link, or a
// device, pipe or socket) is refused by the link rule. A 'file' never reaches here.
function kindWord(kind) {
  if (kind === 'missing') return 'missing';
  if (kind === 'dir') return 'a folder';
  return 'refused by the link rule, or a device, pipe or socket';
}

// One finding per pair at most. `root` is used as given (the caller pins it literally).
export function checkTranslationPairs(root, pairs) {
  const out = [];
  const dating = makeDating(root);
  try {
    for (const raw of pairs) {
      const base = { rule: ruleText(raw), verdict: 'SUSPECTED', sourceDate: null, counterpartDate: null };
      const p = parsePair(raw);
      if (p.invalid) {
        out.push({ ...base, check: 'pair-invalid', source: null, counterpart: null, reason: `not read: ${p.invalid}` });
        continue;
      }
      const { source, counterpart } = p;
      const base2 = { ...base, source, counterpart };
      const sourceKind = repoEntryKind(path.join(root, source), root);
      if (sourceKind !== 'file') {
        out.push({ ...base2, check: 'pair-source-missing', reason: `${source} is not a plain file under the root (${kindWord(sourceKind)})` });
        continue;
      }
      const counterKind = repoEntryKind(path.join(root, counterpart), root);
      if (counterKind !== 'file') {
        out.push({ ...base2, check: 'translation-missing', reason: `${counterpart} is not a plain file under the root (${kindWord(counterKind)})` });
        continue;
      }
      const s = dating.dated(source);
      const c = dating.dated(counterpart);
      if (s.reason || c.reason) {
        const why = [s.reason && `${source}: ${s.reason}`, c.reason && `${counterpart}: ${c.reason}`].filter(Boolean).join('; ');
        out.push({ ...base2, check: 'translation-undated', sourceDate: s.date ?? null, counterpartDate: c.date ?? null, reason: why });
        continue;
      }
      if (Date.parse(c.date) < Date.parse(s.date)) {
        out.push({ ...base2, check: 'translation-older', sourceDate: s.date, counterpartDate: c.date,
          reason: `${counterpart} was last committed before ${source}` });
      }
    }
  } finally {
    dating.dispose();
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

// CLI: node translation-pairs.mjs --root=<project root> [--json] [--pair=<source=counterpart> ...]
// The pairs come from the project config (`translationPairs`, read through the one cascade) unless --pair flags are
// given. The flag is for tests and direct use: a SKILL never pastes a config value onto its command line (a cloned
// repository writes that config). Exit 0 whenever the run completed, findings included; exit 2 on a usage error. Never process.exit().
function readListOrReport() {
  try { return readRunList(); } catch (e) { console.error(e.message); process.exitCode = 2; return null; }
}

if (isMainModule(import.meta.url) && !listPathCli()) {
  const args = process.argv.slice(2);
  const rootArg = args.find((a) => a.startsWith('--root='));
  const listed = args.includes('--list');
  const runList = listed ? readListOrReport() : null;
  if (listed && rootArg) {
    console.error('usage: --list and --root=<dir> are two ways to give the root; use one');
    process.exitCode = 2;
  } else if (listed && runList === null) {
    // the refusal is printed and the exit code is 2
  } else if (!listed && (!rootArg || rootArg.length === '--root='.length)) {
    console.error('usage: node translation-pairs.mjs (--list | --root=<project root>) [--json] [--pair=<source=counterpart> ...]');
    process.exitCode = 2;
  } else {
    const root = path.resolve(listed ? runList.root : rootArg.slice('--root='.length)); // used literally, never realpathed (the 29w class)
    const flagged = args.filter((a) => a.startsWith('--pair=')).map((a) => a.slice('--pair='.length));
    const pairs = flagged.length ? flagged : clampedRead(loadMergedConfig({ cwd: root }), 'translationPairs');
    const findings = checkTranslationPairs(root, pairs);
    if (args.includes('--json')) {
      const body = listed ? { findings, runList: { root: runList.root, docs: runList.docs.length } } : { findings };
      console.log(JSON.stringify(body, null, 2));
    } else {
      if (listed) console.log(runListLine(runList));
      for (const f of findings) {
        console.log(`${f.verdict} ${JSON.stringify(f.check)} ${JSON.stringify(f.rule)} ${JSON.stringify(f.reason)}`
          + ` source=${JSON.stringify(f.source)} counterpart=${JSON.stringify(f.counterpart)}`
          + ` sourceDate=${JSON.stringify(f.sourceDate)} counterpartDate=${JSON.stringify(f.counterpartDate)}`);
      }
      console.log(`${findings.length} finding(s) across ${pairs.length} pair(s)`);
    }
  }
}
