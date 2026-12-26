#!/usr/bin/env node
// CoalLedger md-checks — the MECHANICAL doc-structure checks, built ONLY on the
// md-ast tree (never regex over raw markdown — the anti-cry-wolf property the
// whole suite stands on, blueprint §2). Deterministic DETECTION only:
// findings carry NO severity field ON PURPOSE — severity needs CONTEXT
// (a broken link in an archived doc = LOW, a wrong security anchor = CRITICAL)
// and is assigned by the agent per the doc-structure SKILL contract (§6).
//
// Checks (ids are stable API):
//   heading-skip        heading level jumps down more than one (h1 -> h3)
//   heading-multiple-h1 more than one top-level heading in a doc
//   heading-duplicate   two sibling headings (same parent node) with identical
//                       rendered text — a plain #slug link reaches only the
//                       FIRST heading in the whole document to CLAIM that
//                       slug, which can be neither one of the pair: slug
//                       claims are text-INDEPENDENT (first-come, document
//                       order), so an earlier heading with DIFFERENT text can
//                       claim the slug before either duplicate gets a look
//                       (the CHECK is sibling-scoped, the SLUG claim is not);
//                       suffixed anchors are order-fragile. Format-
//                       general (markdown, HTML id, screen-reader). Siblings-
//                       only: CHANGELOG ### Added under different ## versions
//                       is NOT flagged (different parent nodes). Keyed on text,
//                       not slug — "Setup!" and "Setup" are not flagged (MD024)
//   anchor-missing      #fragment (same-file or file.md#frag) resolves to no
//                       heading slug / HTML id — incl. a case-mismatch hint
//   file-missing        relative link/image/definition target absent on disk
//   table-ragged        body row with MORE cells than the header (GitHub drops
//                       the extras — silent content loss; FEWER cells pad
//                       empty and render fine, so they are NOT flagged)
//   ref-undefined       full/collapsed reference [text][label] with no
//                       definition (renders as literal brackets on GitHub)
//   def-orphan          a [label]: definition no reference ever uses
//   bare-url            a raw http(s)/www URL in prose text (GFM auto-links
//                       it, CommonMark does not; MD034 class — style signal)
//   image-alt-missing   image or image-reference with empty/whitespace-only
//                       alt — covers inline images (![alt](url)) and every
//                       imageReference form (full/collapsed/shortcut).
//                       SUSPECTED-ONLY, ALWAYS — carries
//                       finding.suspected = true and is never promoted to
//                       CONFIRMED: empty alt is WCAG-1.1.1-CORRECT for a
//                       purely decorative image, so decorative-vs-content
//                       intent is a human call the engine cannot make (MD045)
//   doc-too-large       pre-parse short-circuit: input over MAX_DOC_BYTES is
//                       refused, never parsed. Covers SIZE only — a small
//                       doc with deep container nesting is a SEPARATE
//                       parser-DoS vector, gated by doc-too-nested below
//                       (board U13/F1)
//   doc-too-nested      blockquote/list container nesting over MAX_CONTAINER_DEPTH
//                       is refused by the PARSER (md-ast.mjs, err.code
//                       MD_TOO_NESTED) and mapped here by that code (T-117):
//                       deep container-marker runs (any mix of `>`,
//                       `-`/`+`/`*`, `N.`/`N)`, NOT blockquote alone) make the
//                       block parser go super-linear (measured: 30,000 markers
//                       ~38s) well under MAX_DOC_BYTES. The refusal is where the
//                       nesting is built, so the guard and the parser cannot
//                       disagree (the old per-line guard could, and did, in
//                       every B-row of scratchpad/32a/r-class.md);
//                       a try/catch around parseMarkdown is
//                       the backstop for whatever this guard doesn't
//                       enumerate (board U13/F1, corrected in the
//                       findings-back round: the first version was
//                       blockquote-only and fence-blind)
//   doc-unreadable      pre-parse short-circuit: a NUL byte in the first 8 KB
//                       (binary/corrupted input) is refused, never parsed —
//                       ALSO the label used when parseMarkdown itself throws
//                       past the doc-too-nested guard (an unenumerated
//                       structural pathology), never a silent crash
//
// Known limits (honest ceiling, mirrors md-ast.mjs):
//   - site-root-relative targets (/path) are SKIPPED — resolving them needs a
//     repo root this module does not assume (no-external-assumption).
//   - bare-url columns inside multi-line text nodes are line-accurate,
//     column-approximate.
//   - this is a STRUCTURAL scanner, not a content validator: garbled-but-NUL-
//     free text (valid UTF-8, no real structure) parses to a near-empty tree
//     — "0 findings" there means "nothing structurally broken found," not
//     "content verified sane." (CORRECTED, board U13/F1: an earlier version
//     of this note claimed "parseMarkdown never throws" — false; it throws
//     RangeError on pathological nesting. checkDocument's own guards catch
//     that before it reaches a caller — see doc-too-nested above — but
//     parseMarkdown called directly, bypassing checkDocument, has no such
//     protection.)
//   - anchorsOf's catch->null treats every unreadable linked target alike
//     (missing, permission-denied, bad encoding) — a cross-file anchor check
//     is silently skipped rather than reported as its own finding.
// Language-neutral: anchors resolve through the Unicode slugger + a
// decodeURIComponent pass, so Thai/CJK headings and percent-encoded fragments
// match exactly (blueprint §4).
//
// Zero external deps (node built-ins only). CLI at the bottom:
//   node md-checks.mjs [--json] <file.md> [more.md ...]
// (path-free on purpose: these exact bytes live in TWO homes — scripts/lib/ and
// the generated skills/doc-structure/lib/ copy — so any location-specific path
// here would be wrong in one of them.)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMarkdown, walk, textContent, makeSlugger, githubSlug, MAX_CONTAINER_DEPTH } from './md-ast.mjs';
import { readRepoFileBounded, repoEntryKind, docReadRoot, readRunList, runListLine, listPathCli, selfCommand, MAX_DOC_BYTES as IO_CEILING_BYTES } from './repo-fs.mjs';

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
// A real anchor id/name only — the negative lookbehind for a word-char or hyphen
// stops `data-id=`, `aria-*=`, `item-name=` etc. from registering a FALSE anchor
// (which would let a genuinely-broken #link pass anchor-missing). HTML comments
// are stripped before this runs (an id inside <!-- --> is never a live anchor).
const HTML_ID_RE = /(?<![\w-])(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
// An HTML comment inside passthrough HTML is removed until none is left (a removal can join the characters around it into
// a new opener), in time that grows with the text. Removed characters are unlinked from a list over the text, never copied.
function linkCharacters(s) {
  const next = new Int32Array(s.length + 1);
  const prev = new Int32Array(s.length + 1);
  for (let i = 0; i <= s.length; i++) {
    next[i] = i + 1;
    prev[i] = i - 1;
  }
  // head: the first linked character; limit: no closer starts at or after it
  return { s, next, prev, gone: new Uint8Array(s.length + 1), head: 0, limit: s.length };
}

function readsAt(list, at, text) {
  let i = at;
  for (const c of text) {
    if (i < 0 || i >= list.s.length || list.s[i] !== c) return false;
    i = list.next[i];
  }
  return true;
}

// The last character of the first closer that begins at or after `from`, or -1.
function closerEnd(list, from) {
  let q = from;
  while (q < list.limit && q < list.s.length) {
    if (list.s[q] === '-' && readsAt(list, q, '-->')) return list.next[list.next[q]];
    q = list.next[q];
  }
  return -1;
}

function unlink(list, first, last) {
  const before = list.prev[first];
  const after = list.next[last];
  for (let c = first; c !== after; c = list.next[c]) list.gone[c] = 1;
  if (before < 0) list.head = after;
  else list.next[before] = after;
  list.prev[after] = before;
  return { before, after };
}

// One round: every candidate that still reads as an opener loses its comment. Returns the places left of each removal.
function removeRound(list, candidates) {
  const joins = [];
  let after = -1;
  for (const p of candidates) {
    if (p < after || list.gone[p] || p >= list.limit || !readsAt(list, p, '<!--')) continue;
    let start = p;
    for (let k = 0; k < 4; k++) start = list.next[start];
    const last = closerEnd(list, start);
    if (last < 0) {
      list.limit = Math.min(list.limit, start);
      break;
    }
    const cut = unlink(list, p, last);
    after = cut.after;
    if (cut.before >= 0) joins.push(cut.before);
  }
  return joins;
}

// Only the openers that a removal has joined: they start at most 3 characters left of a noted place.
function joinedCandidates(list, joins) {
  const found = [];
  for (const place of joins) {
    const near = [];
    let c = place;
    for (let k = 0; k < 3 && c >= 0; k++) {
      if (!list.gone[c]) near.push(c);
      c = list.prev[c];
    }
    for (const p of near.reverse()) {
      if (found.length === 0 || p > found[found.length - 1]) found.push(p);
    }
  }
  return found;
}

function textOf(list) {
  const parts = [];
  let i = list.head;
  while (i < list.s.length) {
    let j = i;
    while (list.next[j] === j + 1 && j + 1 < list.s.length) j++;
    parts.push(list.s.slice(i, j + 1));
    i = list.next[j];
  }
  return parts.join('');
}

function stripHtmlComments(s) {
  if (!s.includes('<!--') || !s.includes('-->')) return s;
  const list = linkCharacters(s);
  let candidates = [];
  for (let i = s.indexOf('<!--'); i >= 0; i = s.indexOf('<!--', i + 1)) candidates.push(i);
  while (candidates.length > 0) candidates = joinedCandidates(list, removeRound(list, candidates));
  return textOf(list);
}
const BARE_URL_RE = /(?:https?:\/\/|www\.)[^\s<>"')\]]+/g;

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// All anchor targets a rendered doc exposes: heading slugs (GitHub dedupe
// order) + explicit ids/names inside passthrough HTML.
export function collectAnchors(root) {
  const slugger = makeSlugger();
  const anchors = new Set();
  walk(root, (node) => {
    if (node.type === 'heading') anchors.add(slugger.slug(textContent(node)));
    if (node.type === 'html') {
      const html = stripHtmlComments(node.value);
      HTML_ID_RE.lastIndex = 0;
      let m;
      while ((m = HTML_ID_RE.exec(html)) !== null) anchors.add(m[1] != null ? m[1] : m[2]);
    }
  });
  return anchors;
}

// Core entry: check ONE document. opts:
//   filePath   absolute or cwd-relative path of the doc (enables relative-file
//              and cross-file-anchor checks; omit for pure in-memory checks)
//   root       29ph/T-107: the run's root. A cross-file target is read and its existence
//              checked ONLY under this root (repoEntryKind / readRepoFileBounded). A target
//              outside the root, or reached through a link, is NOT CHECKED: silent, as the
//              site-root-relative targets are. With no root a cross-file target is not read
//              at all (fail closed); the CLI always passes its base.
//   fileExists / readFile   injectable fs (hermetic tests); when given, they replace the
//              root-bound default for existence and for the read
// A structural health scan never needs to parse a megabyte-scale doc. The parser's
// super-linear paths are fixed at the algorithm level (linear emphasis processing +
// bounded inline-dest/backtick scans in md-ast.mjs); this cap is the BACKSTOP that
// bounds the work on ONE document (incl. the remaining native-scan paths like reference-label/table). It bounds one
// document, not a run over linked ones. Real READMEs/specs sit far under this.
const MAX_DOC_BYTES = 512 * 1024; // 512 KB

// T-117 (32a): the nesting cap is enforced where the parser builds the nesting (md-ast.mjs,
// MAX_CONTAINER_DEPTH, refused with err.code MD_TOO_NESTED). checkDocument maps that refusal to doc-too-nested.
// The per-line guard that stood here was a second, approximate parser: every shape where its line model
// disagreed with the parser was a bypass (T-117, class study scratchpad/32a/r-class.md).

// The decoded target leaves the document's tree: drive-absolute or drive-relative (C:x), rooted (\x, /x), UNC or
// network (\\server, //server), and the \\?\ and \\.\ device forms. path.win32 covers the rooted and UNC cases on any host.
function isNonRelativeTarget(rel) {
  return path.win32.isAbsolute(rel) || path.posix.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)
    || rel.startsWith('\\\\?\\') || rel.startsWith('\\\\.\\');
}

// 29pl bounce 1 (T-107), simplified by 29po bounce 2: the existence answer for a path under a run's root. repoEntryKind (the
// shared reader) answers 'missing' only for an absent path inside the root whose nearest existing folder below the root is a
// plain folder; an outside path, or one below a link, answers 'other'. Those become 'unchecked': no finding, never read.
// Returns 'file' | 'dir' | 'missing' | 'unchecked'.
function rootedTargetState(abs, runRoot) {
  const kind = repoEntryKind(abs, runRoot);
  if (kind === 'other') return 'unchecked'; // outside the root, through a link, or not a plain file or folder
  return kind; // 'file' | 'dir' | 'missing'; 29po: 'missing' is answered only inside the root, by repoEntryKind itself
}

export function checkDocument(src, opts = {}) {
  const filePath = opts.filePath ? path.resolve(opts.filePath) : null;
  // 29ph (T-107): the cross-file anchor target (anchorsOf below) is a REPO-DERIVED path, a link inside the doc
  // being scanned, which may name a file outside the run. It is read and its existence checked only under the
  // run's root: repoEntryKind and readRepoFileBounded both refuse a target outside the root or reached through a
  // link, and a refused target is NOT CHECKED. Without a root nothing is read (fail closed); an injected
  // fileExists/readFile replaces the default for a hermetic test. Still kind-gated and bounded at MAX_DOC_BYTES.
  const runRoot = opts.root ?? null; // not `root`: that name is the parsed AST below
  const readFile = opts.readFile || ((p) => {
    if (runRoot == null) throw new Error(`no root: cross-file target not read: ${p}`); // caught by anchorsOf's own try/catch -> set=null
    const text = readRepoFileBounded(p, runRoot, MAX_DOC_BYTES);
    if (text === null) throw new Error(`unreadable, outside the root, or over MAX_DOC_BYTES: ${p}`); // caught by anchorsOf's own try/catch -> set=null
    return text;
  });
  // The existence state of a cross-file target: 'missing' gives file-missing; 'unchecked' (outside the root, through a
  // link, not a plain file or folder, or no root at all) gives nothing and is never read; 'file' and 'dir' exist.
  function targetState(abs) {
    if (opts.fileExists) return opts.fileExists(abs) ? 'file' : 'missing';
    if (runRoot == null) return 'unchecked';
    return rootedTargetState(abs, runRoot);
  }
  if (typeof src === 'string' && src.length > MAX_DOC_BYTES) {
    return [{ check: 'doc-too-large', line: 1, column: 1, message: `document is ${(src.length / 1048576).toFixed(1)} MB (> ${MAX_DOC_BYTES / 1048576} MB) — too large for a structural scan; split it into smaller docs` }];
  }
  // git/grep/diff's own "is this binary" heuristic: a NUL byte survives utf8
  // decode as literal U+0000, and real text never contains one. Without this,
  // a binary/corrupted .md parses to a near-empty tree -> "0 findings" reads
  // as a clean bill when the doc was never readable as markdown at all.
  if (typeof src === 'string' && src.slice(0, 8000).includes('\0')) {
    return [{ check: 'doc-unreadable', line: 1, column: 1, message: 'document contains a NUL byte in its first 8000 characters — likely binary or corrupted, not scannable as markdown' }];
  }
  // Backstop for any depth/structure pathology this guard did not enumerate
  // (board U13/F1's own note: the guard above is scoped to the ONE
  // reproduced vector; this catches whatever comes next). A parse failure
  // here degrades to a controlled finding instead of crashing the caller —
  // see the CLI loop below, which would otherwise lose every OTHER file's
  // findings in the same batch to one crafted doc.
  let root;
  try {
    root = parseMarkdown(src);
  } catch (e) {
    // T-117: the parser refuses a document nested past MAX_CONTAINER_DEPTH with a typed code. It is the same finding the old pre-parse guard gave, keyed on the code, never the message.
    if (e && e.code === 'MD_TOO_NESTED') {
      return [{ check: 'doc-too-nested', line: 1, column: 1, message: `container nesting (blockquote/list) reaches at least ${e.depth} levels (> ${MAX_CONTAINER_DEPTH}) — too deep for a structural scan; deep nesting makes parsing pathologically slow/unsafe well before this document is otherwise large` }];
    }
    return [{ check: 'doc-unreadable', line: 1, column: 1, message: `document could not be parsed (${e && e.constructor ? e.constructor.name : 'error'}: ${e && e.message ? e.message : 'unknown'}) — a structural pathology the depth guard did not catch; not scannable` }];
  }
  const findings = [];
  const at = (node) => (node && node.position ? node.position.start : { line: 1, column: 1 });
  const add = (check, node, message, extra = {}) => {
    const p0 = extra.point || at(node);
    const f = { check, line: p0.line, column: p0.column, message };
    // Backward-compatible: existing checks omit this field entirely (old
    // shape, unchanged). Only a check that cannot be judged CONFIRMED by the
    // engine itself (decorative-vs-content intent, image-alt-missing) sets it.
    if (extra.suspected) f.suspected = true;
    findings.push(f);
  };

  // ---- headings -------------------------------------------------------------
  let prevDepth = 0;
  let h1Seen = false;
  // heading-duplicate (siblings-only, MD024 semantics): flag a duplicate only
  // when both headings share the same parent section. A CHANGELOG with
  // ### Added under ## 1.0.0 and ### Added under ## 2.0.0 is the
  // keepachangelog format — different parent nodes, not siblings.
  // Same parent node + same text = ambiguous anchors. TWO axes, do NOT
  // "simplify" the message and lose either one: (1) SCOPE — the CHECK is
  // sibling-scoped, the SLUG claim is document-wide, so a plain #slug can
  // reach a heading outside this sibling pair entirely; (2) TEXT vs SLUG —
  // slug claims are first-come by SLUG, not by matching TEXT, so the heading
  // #slug actually reaches may have DIFFERENT text than either duplicate.
  // Repro, same text (pure ASCII): # Setup / ## Section / ### Setup /
  // ### Setup — #setup is the h1's (SCOPE axis: outside the sibling pair),
  // and the flagged pair is #setup-1 / #setup-2.
  // Repro, text DIFFERS (the TEXT-vs-SLUG trap — this axis is easy to miss
  // because the repro above accidentally uses "Setup" for the h1 too):
  // # Setup! / ## Section / ### Setup / ### Setup — #setup STILL belongs to
  // the h1, whose text is "Setup!", not "Setup". Neither flagged duplicate
  // (text "Setup") owns the plain #setup at all; both land on
  // #setup-1 / #setup-2. Verified live: checkDocument('# Setup!\n\n##
  // Section\n\n### Setup\n\n### Setup\n') fires heading-duplicate once, and
  // its message names #setup — a slug this document already gave to a
  // heading whose text is "Setup!".
  // The suffixed anchors (#slug-1) are order-fragile and readers
  // cannot predict them. The defect is format-general: duplicate headings make
  // auto-generated identifiers ambiguous in markdown, HTML, AsciiDoc, and
  // screen-reader jump-to-heading navigation alike.
  // Known limit: headings with different text that slug to the same anchor
  // (e.g. "Setup!" and "Setup" both slug to "setup") are NOT flagged — the
  // key is the rendered text, matching markdownlint MD024 behavior.
  let headingSeq = 0;
  const ancestorId = []; // ancestorId[depth] = id of the current heading at that depth
  const siblingsSeen = new Map(); // "parentId/text" -> first node
  walk(root, (node) => {
    if (node.type !== 'heading') return;
    if (prevDepth && node.depth > prevDepth + 1) {
      add('heading-skip', node, `heading level jumps h${prevDepth} -> h${node.depth} (skipped h${prevDepth + 1})`);
    }
    prevDepth = node.depth;
    if (node.depth === 1) {
      if (h1Seen) add('heading-multiple-h1', node, 'more than one top-level (h1) heading in this document');
      h1Seen = true;
    }
    const text = textContent(node);
    const key = text.trim().toLowerCase();
    if (key) {
      const thisId = ++headingSeq;
      // find the nearest defined ancestor: walk depth-1 down to 1
      let parentId = 0; // 0 = document root
      for (let d = node.depth - 1; d >= 1; d--) {
        if (ancestorId[d] !== undefined) { parentId = ancestorId[d]; break; }
      }
      // register this heading as the ancestor for deeper levels, clear stale
      ancestorId[node.depth] = thisId;
      for (let d = node.depth + 1; d < ancestorId.length; d++) ancestorId[d] = undefined;
      const sibKey = parentId + '/' + key;
      const prev = siblingsSeen.get(sibKey);
      if (prev) {
        // githubSlug, never a hand-rolled one: `\w` is ASCII-only, so a
        // hand-roll prints "#" for a Thai/CJK heading and "#caf-rsum" for
        // "Café résumé". The base (un-suffixed) slug is exactly what "a plain
        // #slug link" means, so no dedupe state is wanted here.
        add('heading-duplicate', node, `duplicate heading "${text}" under the same parent (first at line ${at(prev).line}) — a plain #${githubSlug(text)} link reaches only the first heading in the document to claim that slug, which may be neither one of these two (an earlier heading with different text can claim it first)`);
      } else {
        siblingsSeen.set(sibKey, node);
      }
    }
  });

  // ---- images (alt text) -----------------------------------------------------
  // SUSPECTED-only, ALWAYS (main ruling on PR #11/#12, not a config toggle):
  // the engine can CONFIRM alt is empty, never whether that is right — empty
  // alt is the WCAG-1.1.1-correct choice for a purely decorative image, so
  // decorative-vs-content is a human call. Covers image AND imageReference
  // (full/collapsed/shortcut/inline all normalize to one of these two node
  // types — see md-ast.mjs resolveBracket), and is AST-native so a code span
  // or fenced/indented block showing "![](x)" as documentation stays silent.
  walk(root, (node) => {
    if (node.type !== 'image' && node.type !== 'imageReference') return;
    if ((node.alt || '').trim()) return;
    add('image-alt-missing', node, 'image has empty alt — intentional for purely decorative images (WCAG 1.1.1); a content image needs a description (MD045)', { suspected: true });
  });

  // ---- link / image / definition targets ------------------------------------
  const anchors = collectAnchors(root);
  const targetCache = new Map(); // abs path -> Set(anchors) | null (unreadable)

  function anchorsOf(absPath) {
    if (targetCache.has(absPath)) return targetCache.get(absPath);
    let set = null;
    try {
      const text = readFile(absPath);
      // same caps as the primary doc — a linked target over the size limit OR nested
      // past MAX_CONTAINER_DEPTH is left unchecked: the parser refuses it (MD_TOO_NESTED), so the catch below sets null. 16e (Copilot thread 4227330989): the depth guard the
      // primary doc gets above (CWK-032) was missing on this cross-file path, where a
      // 32 KB target of `> ` markers took 5.6 s to parse and a 64 KB one 26.8 s
      // (quadratic), so a one-line link to a hostile file in the repo hung the scan.
      set = (typeof text === 'string' && text.length > MAX_DOC_BYTES)
        ? null : collectAnchors(parseMarkdown(text));
    } catch { set = null; }
    targetCache.set(absPath, set);
    return set;
  }

  function checkAnchor(node, frag, set, where) {
    const want = safeDecode(frag);
    if (set.has(want)) return;
    if (set.has(want.toLowerCase())) {
      add('anchor-missing', node, `anchor '#${frag}'${where} exists only as '#${want.toLowerCase()}' — GitHub anchors are lowercase (case mismatch)`);
      return;
    }
    add('anchor-missing', node, `anchor '#${frag}'${where} matches no heading or HTML id`);
  }

  function checkTarget(node, url) {
    if (!url) return; // empty href: renders, nothing to resolve (noise if flagged)
    if (SCHEME_RE.test(url) || url.startsWith('//')) return; // external
    if (url.startsWith('#')) { checkAnchor(node, url.slice(1), anchors, ''); return; }
    if (url.startsWith('/')) return; // site-root-relative: skipped (known limit)
    if (!filePath) return; // no doc path -> relative targets unresolvable
    const hashIdx = url.indexOf('#');
    const frag = hashIdx === -1 ? null : url.slice(hashIdx + 1);
    let rel = hashIdx === -1 ? url : url.slice(0, hashIdx);
    const qIdx = rel.indexOf('?');
    if (qIdx !== -1) rel = rel.slice(0, qIdx);
    rel = safeDecode(rel);
    // a target that decodes to an absolute, network or device path is not resolved; only relative targets inside the document's tree are checked
    if (isNonRelativeTarget(rel)) return;
    if (!rel) { if (frag != null) checkAnchor(node, frag, anchors, ''); return; } // "#... " handled; "?x#y" self
    const abs = path.resolve(path.dirname(filePath), rel);
    const state = targetState(abs);
    if (state === 'unchecked') return; // 29ph: a target outside the root or through a link is a named limit, never a finding and never read
    if (state === 'missing') {
      add('file-missing', node, `relative target '${rel}' not found (resolved: ${abs})`);
      return;
    }
    if (frag != null && /\.(md|markdown)$/i.test(abs)) {
      const set = anchorsOf(abs);
      if (set) checkAnchor(node, frag, set, ` in ${rel}`);
    }
  }

  walk(root, (node) => {
    if (node.type === 'link' || node.type === 'image' || node.type === 'definition') checkTarget(node, node.url);
  });

  // ---- tables ----------------------------------------------------------------
  walk(root, (node) => {
    if (node.type !== 'table' || !node.children.length) return;
    const headerCount = node.children[0].children.length;
    for (let r = 1; r < node.children.length; r++) {
      const row = node.children[r];
      if (row.children.length > headerCount) {
        add('table-ragged', row, `row has ${row.children.length} cells but the header has ${headerCount} — GitHub silently drops the extra cell(s)`);
      }
    }
  });

  // ---- references ------------------------------------------------------------
  const defs = new Map();
  walk(root, (node) => { if (node.type === 'definition') defs.set(node.identifier, node); });
  const used = new Set();
  walk(root, (node) => {
    if (node.type === 'linkReference' || node.type === 'imageReference') {
      used.add(node.identifier);
      if (!defs.has(node.identifier)) {
        add('ref-undefined', node, `reference '[${node.label}]' has no matching definition — it renders as literal bracket text`);
      }
    }
  });
  for (const [id, def] of defs) {
    if (!used.has(id)) add('def-orphan', def, `definition '[${def.label}]' is never referenced`);
  }

  // ---- bare URLs in prose ------------------------------------------------------
  const LINKISH = new Set(['link', 'linkReference', 'image', 'imageReference', 'definition']);
  walk(root, (node, ancestors) => {
    if (node.type !== 'text') return;
    if (ancestors.some((a) => LINKISH.has(a.type))) return;
    BARE_URL_RE.lastIndex = 0;
    let m;
    while ((m = BARE_URL_RE.exec(node.value)) !== null) {
      const url = m[0].replace(/[.,;:!?]+$/, '');
      const before = node.value.slice(0, m.index);
      const nl = before.lastIndexOf('\n');
      const base = at(node);
      const point = nl === -1
        ? { line: base.line, column: base.column + m.index }
        : { line: base.line + (before.split('\n').length - 1), column: m.index - nl }; // column approximate on wrapped lines
      add('bare-url', node, `bare URL '${url}' in prose — wrap it as a markdown link (<${url}> or [text](${url}))`, { point });
    }
  });

  findings.sort((a, b) => a.line - b.line || a.column - b.column);
  return findings;
}

// ---------------------------------------------------------------------------
// CLI (agent-invoked scan path — CLI discipline: fail LOUD on unreadable input,
// findings themselves are data, not failure)
// ---------------------------------------------------------------------------

// MED-3 (r34 INSPECT): the original guard here compared import.meta.url
// against pathToFileURL(process.argv[1]) -- a LEXICAL compare, since
// import.meta.url is the loader's REALPATH of the entry while argv[1] is
// only path.resolve'd. Through a junction or a symlinked ~/.claude the two
// never matched and this shipped engine printed nothing and exited 0,
// reading as a clean bill. This room paid for the identical
// lexical-vs-realpath defect at CWK-078.
// fs.realpathSync.native on BOTH sides (.native, never plain -- plain does
// not expand a Windows 8.3 short name, AGENTS.md Hard-won lessons); an
// unresolvable path fails CLOSED (treated as NOT the entry) inside a
// try/catch that never throws past it -- an importer must still see its own
// exit code untouched (LOW-3). Duplicated per file, not shared: this file
// ships standalone into a copied skill folder with no scripts/lib sibling,
// so a shared helper would break the self-contained-engine property --
// kept identical across all six of this room's guarded scripts instead.
function isMainModule(url) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync.native(fileURLToPath(url)) === fs.realpathSync.native(process.argv[1]);
  } catch {
    return false;
  }
}

function readListOrReport() {
  try { return readRunList(); } catch (e) { console.error(e.message); process.exitCode = 2; return null; }
}

if (isMainModule(import.meta.url) && !listPathCli()) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const listed = args.includes('--list');
  const rootArg = args.find((a) => a.startsWith('--root='));
  const runList = listed ? readListOrReport() : null;
  const root = listed ? runList?.root : (rootArg ? rootArg.slice('--root='.length) : undefined);
  const files = listed ? (runList?.docs ?? []) : args.filter((a) => a !== '--json' && !a.startsWith('--root='));
  if (listed && rootArg) {
    console.error('usage: --list and --root=<dir> are two ways to give the root; use one');
    process.exitCode = 2;
  } else if (!files.length && !(listed && runList === null)) {
    console.error(`usage: ${selfCommand(import.meta.url)} [--json] [--list | --root=<dir> <file.md> [more.md ...]]`);
    process.exitCode = 1;
  }
  // Under --json, stdout is the array alone; the run list line is a diagnostic, so it goes to stderr.
  if (listed && runList) (json ? console.error : console.log)(runListLine(runList));
  const out = [];
  let total = 0;
  for (const f of files) {
    let src;
    // T-17: a doc named on the command line may sit in a cloned repository. It is read kind-gated (a FIFO or
    // device is refused before it is opened), bounded at the I/O ceiling (4 MB) rather than this file's own 512 KB
    // MAX_DOC_BYTES (a real over-512 KB doc still reaches checkDocument and comes back as a `doc-too-large`
    // finding), and under a literal root (repo-fs.mjs docReadRoot): a link at a folder between that root and the file,
    // a file link that leaves its own folder, or a file outside the root is refused; a file link that stays inside its
    // own folder is read. --root is the project folder; without it the filesystem root of the path is the root.
    // 29ph: the same base is the root every cross-file anchor target is checked under (checkDocument's opts.root below).
    const base = docReadRoot(f, root);
    try {
      // 29pl bounce 1: a named doc gets the same existence answer as a cross-file target. Only a path inside the root can
      // answer ENOENT; an outside path, or one reached through a link, gets the one generic refusal, present or absent.
      const state = rootedTargetState(path.resolve(f), base);
      src = state === 'unchecked' ? null : readRepoFileBounded(f, base, IO_CEILING_BYTES);
      if (src === null) {
        throw state === 'missing'
          ? new Error(`ENOENT: no such file, open '${f}'`)
          : new Error(`refused: '${f}' is not a plain file reached from the run root through real folders only, or it is over the ${IO_CEILING_BYTES / 1048576} MB I/O ceiling`);
      }
    } catch (e) {
      console.error(`FAIL ${f}: ${e.message}`);
      process.exitCode = 1;
      continue;
    }
    let findings;
    try {
      findings = checkDocument(src, { filePath: f, root: base }); // 29ph: the cross-file reach is the run's root (docReadRoot), never unbounded
    } catch (e) {
      // Backstop of the backstop: checkDocument itself should never throw
      // (both guards above degrade to a finding), but the batch must not
      // lose every OTHER file's findings to one file's bug either way.
      console.error(`FAIL ${f}: ${e && e.message ? e.message : e}`);
      process.exitCode = 1;
      continue;
    }
    total += findings.length;
    if (json) {
      out.push({ file: f, findings });
    } else {
      for (const x of findings) console.log(`${f}:${x.line}:${x.column} [${x.check}] ${x.message}`);
    }
  }
  if (json) console.log(JSON.stringify(out, null, 2));
  else console.log(`${total} finding(s) across ${files.length} file(s)`);
}
