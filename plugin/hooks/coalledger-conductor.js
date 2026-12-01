#!/usr/bin/env node
'use strict';
// CoalLedger SessionStart conductor (Phoenix-13 hook: fail-silent, zero-dep,
// no network, no spawn, never process.exit — hooks-safety.md). Injects the
// docs-health offer rules so the suite drives itself: the user remembers no
// commands, the agent offers the right doc canary on domain entry, and every
// costly action asks first.
//
// The full 6+1 canary set is live (blueprint §1/§8). Lines stay TERSE — this
// directive is paid every session (skill-authoring §1); the shared offer rules
// live ONCE in HEAD/TAIL, each canary line only names its niche. doc-leak is
// additionally gated by the `docLeak` config key (blueprint §8: default on,
// a private-only project turns it off).
//
// Docs have NO chokepoint (SKILL-REPO-PATTERN Layer 8): they are not loaded
// per-session, so coverage is the gold-standard 3-motion shape — install-scan
// the past + trigger on the present (this conductor's domain-entry offers) +
// template-bind the future. A Stop-hook auto-quick SCAN on touched doc files is
// still a later phase — note the shipped Stop hook (coalledger-drift-stop.js) is
// NOT it: that one is the quiet non-canary memory-drift advisory, and the scan
// tier must never be welded onto its channel (blueprint §5).
//
// The engine lives in ../scripts/lib/*.mjs (ESM) — dynamically imported so
// this CJS hook and the agent-invoked scripts share ONE config implementation
// (a hook that reimplements config-load silently diverged once in a sibling;
// never again).
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const DAY_MS = 86400000;

// The 6+1 canary map (blueprint §1 + §8). doc-leak also rides the docLeak
// config gate (checked in main).
const CANARIES = [
  { name: 'doc-structure', line: '- doc-structure (mechanical, ~free): broken links/anchors · heading hierarchy · duplicate sibling headings · table shape · orphan/undefined refs · bare URLs · image alt text (SUSPECTED-only, no toggle) — run the AST engine the way its skill contract states (the skill ships it beside itself), never re-derive by eye.' },
  { name: 'doc-grounding', line: '- doc-grounding (semantic + mechanical recompute): doc claims vs their source of truth (code · data · original text · reality); offline degrades to "⚠️ unverified", never a guess.' },
  { name: 'doc-standard', line: '- doc-standard (semantic + mechanical): missing/incomplete vs the doc kind\'s standard (required sections, undocumented public surface).' },
  { name: 'doc-rot', line: '- doc-rot (mechanical age-markers + semantic): stale versions/dates/badges, dead TODOs, superseded instructions.' },
  { name: 'doc-consistency', line: '- doc-consistency (mechanical + semantic): declared translation pairs (translationPairs) missing or older; docs contradicting each other, terminology drift, cross-language drift.' },
  { name: 'doc-quality', line: '- doc-quality (semantic + mechanical): bloat, unclear prose, language mechanics (typo/grammar/spelling/orthography).' },
  { name: 'doc-leak', gated: 'docLeak', line: '- doc-leak (semantic, SUSPECTED-only — the human judges): prose-level sensitive content in a public-facing doc (internal URLs, personal data, unpublished plans). Token-shaped secrets stay gitleaks\' job.' },
];

const HEAD = '[CoalLedger] docs-health canary suite installed (6+1 doc canaries). Conduct it (answer in the USER\'S language; offer via your question tool; never auto-run costly work without a chosen option):\n- Domain entry: when the user edits or discusses a README, doc, spec, or translation file, OFFER the most relevant canary ONCE per session (Run now / Queue for later / Skip). Mechanical layers are ~free and report-only; semantic (Full) layers are paid — always a separate consent. Severity is judged by CONTEXT, never mechanically. The set:';
const TAIL = [
  '- Honor every .coalledger.json override if present (the installed commented file documents all keys).',
  '- Self error-report: if a CoalLedger component misbehaves, OFFER to file it at https://github.com/TheColliery/CoalLedger/issues with a user-reviewed summary — never auto-submit.',
];

function lib(name) {
  return pathToFileURL(path.join(__dirname, '..', 'scripts', 'lib', name)).href;
}

// Self-update scheduling (series-standard kind-1, the CoalMine/CoalWash GOLD
// shape): the HOOK only SCHEDULES via a throttled crash-safe stamp — written
// BEFORE the directive prints so a crash never re-nags; no network ever. The
// AGENT verifies + offers, consent-gated.
//
// Namespace campaign (#69+#39, owner-designated 2026-08-08): the stamp is
// this room's ONE machine-global scratch state (verified: nothing else under
// hooks/*.js writes outside os.tmpdir() or this one path) and moves to
// ~/.claude/coal/coalledger/update-check, same shape as CoalWash's already-
// shipped #39 (scripts/lib/caliper.mjs readUpdateStamp/writeUpdateStamp).
// Read-new-fallback-old: try the new path, then the old root dotfile, so a
// machine that checked recently under the old scheme doesn't immediately
// re-check the moment this ships — but never write to the old path again.
// Write-new-drop-old: write the new path, then delete the old one if it
// exists (no-old-version-leftover). unlinkSync wrapped fail-silent per
// hooks-safety.md Phoenix #4 (this is hook code).
function updateDue(cfg, clampedRead) {
  try {
    if (clampedRead(cfg, 'updateMode') === 'off') return false;
    const days = clampedRead(cfg, 'updateCheckDays');
    const stamp = path.join(os.homedir(), '.claude', 'coal', 'coalledger', 'update-check');
    const oldStamp = path.join(os.homedir(), '.claude', '.coalledger-update-check');
    let last = 0;
    try { last = Number(String(fs.readFileSync(stamp, 'utf8')).trim()) || 0; } catch {
      try { last = Number(String(fs.readFileSync(oldStamp, 'utf8')).trim()) || 0; } catch {}
    }
    const now = Date.now();
    if (last && now - last < days * DAY_MS) return false;
    try {
      fs.mkdirSync(path.dirname(stamp), { recursive: true });
      // 32a U4 (class v LOW + R-035): a per-pid temp opened 'wx' (a brand-new name, never followed), then a rename over the stamp. The rename replaces the
      // directory entry, so a link or hard link planted at the stamp is replaced and never written through (node/runtime.md section 5). A failed step
      // removes only the temp this run created, and the old stamp stays.
      const temp = `${stamp}.tmp-${process.pid}`;
      let created = false;
      try {
        const fd = fs.openSync(temp, 'wx');
        created = true;
        try { fs.writeSync(fd, String(now)); } finally { fs.closeSync(fd); }
        fs.renameSync(temp, stamp);
      } catch (e) {
        if (created) { try { fs.unlinkSync(temp); } catch {} }
        throw e;
      }
      try { fs.unlinkSync(oldStamp); } catch {} // best-effort, fail-silent
    } catch {}
    return true;
  } catch { return false; }
}

// Shared offer assembly — ONE text source for the CC SessionStart path below
// AND the Antigravity adapter (hooks/ag-conductor.js, which require()s this;
// the CoalFace/CoalHearth shared-core one-flock pattern — a re-typed offer list
// silently diverged once in a sibling; never again). Returns null when the
// conductor is gated fully off (mode off / disabledCanaries conductor|all),
// else the offer lines ([] in manual mode — offers silent; callers append
// their own platform-specific lines, e.g. the CC self-update nudge).
//
// UMB-133: `notices` = config-path lines from config-load.mjs `configNotices`
// (a LEGACY hit, or an IGNORED file at a path nothing reads), passed in as a
// THUNK by each CALLER bound to its own cwd — the CC path uses the process cwd,
// the AG adapter its payload workspace — so both platforms get them by
// construction from this ONE assembly. They are appended after the offer block,
// and in MANUAL mode they are the only lines, the same shape as the CC
// self-update nudge (offers silent, a caller-owned line still emitted).
// THE PHOENIX #13 CEILING, named here rather than discovered later: a fully
// gated-off conductor returns null BEFORE notices are considered, and that
// silence is a consent gate (mode off / disabledCanaries conductor|all) that
// stays. So a user who turned CoalLedger off, or who silenced the conductor,
// gets NO notice from this hook — a config written at a path that is never
// read stays invisible to them here. `/coalledger:stats` is their channel —
// at PROSE strength, and the distinction is load-bearing: `configNotices` is
// called by these two conductors and by nothing else, so stats does not
// COMPUTE these lines, the agent assembles them by checking those paths, and
// THE TWO CAN DIFFER (`commands/stats.md` ships exactly that wording; a
// parity guarantee here would be false). A runtime warning is not a channel
// at all, because a hook may emit on no surface but its sanctioned
// SessionStart one.
// bounce-1 F4 — THE THUNK IS THE SHAPE, and the parameter accepts NOTHING ELSE
// (no array form): building notices costs a root walk plus up to ten stats, and
// both gates below can return before a single line is used, so an off-mode user
// was paying for output nobody sees. The gate is not duplicated in the two
// callers — that is why this assembly is shared at all (the CONSTRAINT this fix
// was given) — so the laziness has to live on THIS side of it, which a value
// parameter cannot express: whoever computes an array has already paid. An
// array|function union would let a future caller silently revert to eager at
// its own call site, the exact defect; refusing the array makes eager
// impossible by construction. Phoenix #4's fail-silent wrap travels with the
// call: it is HERE now, not in the callers.
function buildOffers(cfg, clampedRead, notices) {
  const mode = clampedRead(cfg, 'coalledgerMode');
  if (mode === 'off') return null; // fully silent
  const disabled = clampedRead(cfg, 'disabledCanaries');
  if (disabled.includes('conductor') || disabled.includes('all')) return null;
  const out = [];
  // Canary offers only in auto; manual keeps them silent but callers may still
  // emit their own lines (the CC path's self-update scheduler — standard
  // system #3 is orthogonal to the conductor offers).
  if (mode === 'auto') {
    const offers = CANARIES
      .filter((c) => !disabled.includes(c.name) && (!c.gated || clampedRead(cfg, c.gated) === true))
      .map((c) => c.line);
    if (offers.length) out.push(HEAD, ...offers, ...TAIL);
  }
  // Past both gates: only now is the probe worth paying for.
  if (typeof notices === 'function') {
    // A notice must never cost the user their offers: any failure is swallowed.
    try { out.push(...notices()); } catch { /* fail-silent (Phoenix #4) */ }
  }
  return out;
}

// The language-lock trailer (null when language is 'auto') — shared with the AG
// adapter so the user-visible wording can never fork between platforms.
function languageLine(language) {
  if (language === 'auto') return null;
  return `[CoalLedger] (language=${language} — deliver user-facing prose in that language; keep technical terms, commands, and paths verbatim)`;
}

async function main() {
  const [{ loadMergedConfig, configNotices }, { clampedRead }] = await Promise.all([
    import(lib('config-load.mjs')),
    import(lib('config-schema.mjs')),
  ]);

  const cfg = loadMergedConfig();
  // LAZY (F4): the thunk is resolved inside buildOffers, past its gates — so a
  // gated-off session never pays the root walk. The try/catch lives there too.
  const out = buildOffers(cfg, clampedRead, () => configNotices());
  if (!out) return; // off / disabled — silent, no update scheduling either

  if (updateDue(cfg, clampedRead)) {
    out.push('[CoalLedger] [self-update due] Offer the update check: web-check the latest CoalLedger tag vs the installed plugin.json version; if newer, OFFER `claude plugin update coalledger@coalledger`; if current, say "up to date"; if git/network is unavailable, say so and suggest updating manually later (never assume). Consent-gated; the hook only scheduled it.');
  }

  if (out.length) {
    const lang = languageLine(clampedRead(cfg, 'language'));
    if (lang) out.push(lang);
    console.log(out.join('\n')); // sanctioned SessionStart context-injection channel (Phoenix #13)
  }
}

// Shared pieces for the AG adapter (require.main gate below keeps requiring
// this module side-effect-free — the CC path runs only when invoked directly).
module.exports = { buildOffers, languageLine, lib };

if (require.main === module) {
  main().catch(() => {
    // Phoenix #4: fail-silent, never throw, never crash the parent agent.
  });
}
// No process.exit() — Phoenix #4 (would truncate the sanctioned stdout write above).
