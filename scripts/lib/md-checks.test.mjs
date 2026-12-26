// md-checks fixture tests — the anti-cry-wolf gate. Two properties, both hard:
//   (1) every PLANTED defect in the defect fixtures is found (exact check id +
//       exact line — recall);
//   (2) ZERO findings on the decoy fixtures, which are stuffed with things
//       that LOOK broken to a regex but render fine (precision = the product).
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SANDBOX_ENV } from '../test-sandbox.mjs';
import { fileURLToPath } from 'node:url';
import { checkDocument } from './md-checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(here, '..', 'fixtures');
const CLI = path.join(here, 'md-checks.mjs');

function run(name) {
  const p = path.join(FIX, name);
  return checkDocument(fs.readFileSync(p, 'utf8'), { filePath: p, root: FIX }); // 29ph: the fixtures folder is the run's root
}
const pairs = (f) => f.map((x) => `${x.check}@${x.line}`).sort();

test('defects-structure.md: every planted defect found — exact check ids and lines', () => {
  const findings = run('defects-structure.md');
  assert.deepStrictEqual(pairs(findings), [
    'anchor-missing@17', // cross-file: defects-target.md#not-there
    'anchor-missing@7', // #no-such-heading
    'anchor-missing@9', // case mismatch
    'bare-url@27',
    'def-orphan@29',
    'file-missing@11', // ./no-such-file.md
    'file-missing@13', // dead image
    'heading-duplicate@35', // second "## Setup" — anchor silently points to first
    'heading-multiple-h1@5',
    'heading-skip@3',
    'image-alt-missing@15', // ![](https://example.com/logo.png), empty alt
    'ref-undefined@25',
    'table-ragged@23',
  ].sort());
});

test('defects-structure.md: the planted image-alt-missing finding is SUSPECTED, never CONFIRMED', () => {
  const f = run('defects-structure.md').find((x) => x.check === 'image-alt-missing');
  assert.ok(f, 'image-alt-missing must fire on the planted empty-alt image');
  assert.strictEqual(f.suspected, true);
  assert.ok(/WCAG 1\.1\.1/.test(f.message), f.message);
});

test('defects-structure.md: the case-mismatch finding says so', () => {
  const f = run('defects-structure.md').find((x) => x.line === 9);
  assert.ok(/case mismatch|lowercase/.test(f.message), f.message);
});

test('defects-thai.md: broken Thai anchors found (raw + percent-encoded), good Thai anchor silent', () => {
  const findings = run('defects-thai.md');
  assert.deepStrictEqual(pairs(findings), ['anchor-missing@3', 'anchor-missing@7']);
});

test('decoy-clean.md: ZERO findings (the anti-cry-wolf property)', () => {
  const findings = run('decoy-clean.md');
  assert.deepStrictEqual(findings, [], JSON.stringify(findings, null, 2));
});

test('decoy-thai.md: ZERO findings on Thai/CJK content', () => {
  const findings = run('decoy-thai.md');
  assert.deepStrictEqual(findings, [], JSON.stringify(findings, null, 2));
});

test('without filePath: relative-target checks are skipped, anchor checks still run', () => {
  const findings = checkDocument('# T\n\n[dead](./gone.md) [bad](#nope)\n');
  assert.deepStrictEqual(findings.map((f) => f.check), ['anchor-missing']);
});

test('fileExists is injectable (hermetic file checks)', () => {
  const seen = [];
  const findings = checkDocument('[x](./a.md) [y](./b.md)\n', {
    filePath: path.join(FIX, 'virtual.md'),
    fileExists: (p) => { seen.push(p); return p.endsWith('a.md'); },
  });
  assert.strictEqual(findings.length, 1);
  assert.ok(findings[0].message.includes('b.md'));
  assert.strictEqual(seen.length, 2);
});

// T-29 (order 29am): a link target that DECODES to an absolute, network or device path is never resolved. The check runs
// on the decoded text: the raw URL passes every raw-string test.
const LEAVES_TREE = ['%5C%5Cs%5Cx.md', '%2F%2Fs/y.md', 'C%3A%5Cx.md', 'C%3Ax.md', '%5C%5C%3F%5CC:%5Cx.md'];

test('a percent-decoded network-path link target is never resolved: no fileExists call, no finding', () => {
  const seen = [];
  const findings = checkDocument('[a](%5C%5Cserver.example.invalid%5Cshare%5Cx.md) [b](%2F%2Fserver.example.invalid/share/y.md)\n', {
    filePath: path.join(FIX, 'virtual.md'),
    fileExists: (p) => { seen.push(p); return false; },
  });
  assert.deepStrictEqual(seen.filter((p) => p.includes('server.example.invalid')), []);
  assert.deepStrictEqual(findings.filter((f) => f.check === 'file-missing'), []);
});

for (const target of LEAVES_TREE) {
  test(`a link target decoding to a non-relative path is not resolved: ${target}`, () => {
    const seen = [];
    const findings = checkDocument(`[a](${target})\n`, {
      filePath: path.join(FIX, 'virtual.md'),
      fileExists: (p) => { seen.push(p); return false; },
    });
    assert.strictEqual(seen.length, 0, `fileExists called with ${JSON.stringify(seen)}`);
    assert.deepStrictEqual(findings, []);
  });
}

test('relative link targets inside the tree are still resolved and checked (every form)', () => {
  const seen = [];
  const findings = checkDocument('[a](./a.md) [b](../b.md) [c](sub/c.md#frag) [d](d%20e.md) [e](%E0%B8%81.md)\n', {
    filePath: path.join(FIX, 'virtual.md'),
    fileExists: (p) => { seen.push(p); return true; },
  });
  for (const tail of ['a.md', 'b.md', path.join('sub', 'c.md'), 'd e.md', 'ก.md']) {
    assert.ok(seen.some((p) => p.endsWith(tail)), `resolved ${tail}`);
  }
  assert.deepStrictEqual(findings, []);
});

test('a missing relative link target still gives file-missing', () => {
  const findings = checkDocument('[x](./missing.md)\n', {
    filePath: path.join(FIX, 'virtual.md'),
    fileExists: () => false,
  });
  assert.deepStrictEqual(findings.map((f) => f.check), ['file-missing']);
});

test('cross-file anchors read the target through the injectable readFile', () => {
  const findings = checkDocument('[ok](./t.md#real) [bad](./t.md#fake)\n', {
    filePath: path.join(FIX, 'virtual.md'),
    fileExists: () => true,
    readFile: () => '# Real\n',
  });
  assert.strictEqual(findings.length, 1);
  assert.ok(findings[0].message.includes('#fake'));
});

test('table-ragged flags ONLY rows with extra cells (fewer cells pad and render fine)', () => {
  const findings = checkDocument('| a | b |\n| --- | --- |\n| 1 |\n| 1 | 2 | 3 |\n');
  assert.strictEqual(findings.length, 1);
  assert.strictEqual(findings[0].check, 'table-ragged');
  assert.strictEqual(findings[0].line, 4);
});

test('bare-url is line-accurate inside a wrapped paragraph', () => {
  const findings = checkDocument('start of paragraph\nwraps to https://example.com/here now\n');
  assert.strictEqual(findings.length, 1);
  assert.strictEqual(findings[0].line, 2);
});

test('duplicate headings resolve through GitHub dedupe suffixes, and one-past fails', () => {
  const src = '## Dup\n\n## Dup\n\n[a](#dup) [b](#dup-1) [c](#dup-2)\n';
  const findings = checkDocument(src);
  // heading-duplicate fires on the second "## Dup" + anchor-missing on #dup-2
  assert.strictEqual(findings.length, 2);
  assert.ok(findings.some(f => f.check === 'anchor-missing' && f.message.includes('#dup-2')));
  assert.ok(findings.some(f => f.check === 'heading-duplicate'));
});

// The message names the anchor a reader would type, so it must come from the
// SHIPPED slugger. A hand-rolled `\w`-based one is ASCII-only: it emits a bare
// "#" for Thai/CJK and "#caf-rsum" for "Café résumé" — contradicting the
// language-neutral guarantee (md-checks.mjs header, doc-structure frontmatter)
// in a suite that ships Thai fixtures. Detection is keyed on raw text and is
// unaffected either way, so ONLY the emitted string can catch this.
import { githubSlug } from './md-ast.mjs';

test('heading-duplicate prints the real Unicode anchor, not an ASCII-only slug', () => {
  for (const heading of ['การติดตั้ง', '安装步骤', 'Café résumé', 'Setup Guide']) {
    const f = checkDocument(`## ${heading}\n\n## ${heading}\n`).find((x) => x.check === 'heading-duplicate');
    assert.ok(f, `no heading-duplicate raised for "${heading}"`);
    const printed = /a plain #(\S*) link/.exec(f.message);
    assert.ok(printed, `message shape changed, anchor not locatable: ${f.message}`);
    assert.strictEqual(printed[1], githubSlug(heading), `anchor printed for "${heading}"`);
  }
});

// ---------------------------------------------------------------------------
// image-alt-missing (SUSPECTED-only, always-on, no config toggle — main
// ruling on PR #11/#12: skip-not-important / fill-what-matters, never
// on/off; decorative-vs-content is a human call, so the finding never
// becomes CONFIRMED regardless of how it is configured)
// ---------------------------------------------------------------------------

test('image-alt-missing fires on an empty-alt image', () => {
  const findings = checkDocument('# T\n\n![](./x.png)\n');
  assert.strictEqual(findings.length, 1);
  assert.strictEqual(findings[0].check, 'image-alt-missing');
  assert.strictEqual(findings[0].suspected, true);
});

test('image-alt-missing is silent when alt text is present', () => {
  const findings = checkDocument('# T\n\n![a logo](./x.png)\n');
  assert.ok(!findings.some((f) => f.check === 'image-alt-missing'));
});

test('image-alt-missing fires on whitespace-only alt (trimmed to empty)', () => {
  const findings = checkDocument('# T\n\n![   ](./x.png)\n');
  assert.strictEqual(findings.filter((f) => f.check === 'image-alt-missing').length, 1);
});

test('image-alt-missing fires on the imageReference node type (full reference form)', () => {
  // Full reference is the one reference form whose alt is independent of its
  // label (![alt][label]) -- alt empty is meaningful here.
  const src = ['# T', '', '![][full-ref]', '', '[full-ref]: ./a.png', ''].join('\n');
  const findings = checkDocument(src).filter((f) => f.check === 'image-alt-missing');
  assert.strictEqual(findings.length, 1);
  assert.strictEqual(findings[0].suspected, true);
});

test('image-alt-missing is silent on collapsed/shortcut forms, whose alt IS the label text', () => {
  // ![label][] and ![label] use the bracket content as BOTH the reference
  // label and the alt -- structurally never empty when the label resolves.
  const src = [
    '# T', '', '![collapsed-ref][]', '![shortcut-ref]', '',
    '[collapsed-ref]: ./a.png', '[shortcut-ref]: ./b.png', '',
  ].join('\n');
  const findings = checkDocument(src).filter((f) => f.check === 'image-alt-missing');
  assert.strictEqual(findings.length, 0, JSON.stringify(findings, null, 2));
});

test('image-alt-missing is silent on a code span or fenced block (AST-native, not regex)', () => {
  const src = '# T\n\n`![](x.png)` and:\n\n```\n![](x.png)\n```\n';
  const findings = checkDocument(src);
  assert.ok(!findings.some((f) => f.check === 'image-alt-missing'));
});

test('CONFIRMED checks never carry a suspected field (backward compat — old finding shape unchanged)', () => {
  const findings = checkDocument('# T\n\n[dead](./gone.md)\n', { filePath: path.join(FIX, 'virtual.md'), root: FIX });
  assert.strictEqual(findings.length, 1);
  assert.strictEqual(findings[0].check, 'file-missing');
  assert.ok(!('suspected' in findings[0]));
});

// ---------------------------------------------------------------------------
// CLI surface
// ---------------------------------------------------------------------------

test('CLI --json: exit 0, parseable JSON, counts match the library', () => {
  const r = spawnSync(process.execPath, [CLI, '--json', path.join(FIX, 'defects-structure.md')], { encoding: 'utf8', env: SANDBOX_ENV });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].findings.length, run('defects-structure.md').length);
});

test('CLI human output: one line per finding + a summary line', () => {
  const r = spawnSync(process.execPath, [CLI, path.join(FIX, 'decoy-clean.md')], { encoding: 'utf8', env: SANDBOX_ENV });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('0 finding(s) across 1 file(s)'));
});

test('CLI fails loud on an unreadable file (exit 1) but still checks the rest', () => {
  const r = spawnSync(process.execPath, [CLI, path.join(FIX, 'does-not-exist.md'), path.join(FIX, 'decoy-thai.md')], { encoding: 'utf8', env: SANDBOX_ENV });
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes('FAIL'));
  assert.ok(r.stdout.includes('0 finding(s)'), 'the readable file was still checked');
});

// --- H1 (CoalBoard dogfood): the parser must not go quadratic on crafted docs ---
import { parseMarkdown } from './md-ast.mjs';

const countNodes = (doc, type) => { let c = 0; walk(parseMarkdown(doc), (n) => { if (n.type === type) c++; }); return c; };

test('H1: an inline destination past MAX_INLINE_DEST stays literal text (the bound that keeps `[a](` repeated linear), and one inside it is still a link', () => {
  // `[a](` repeated N: each `]` used to re-scan the tail to EOS -> O(N^2) hang (~700ms at 4000, ~2.9s at 8000).
  // The bound is MAX_INLINE_DEST (2048): the scan gives up past it and the text stays literal. The proof is the
  // BOUND ITSELF, not a clock (testing.md Determinism): a closed link whose destination is 3000 characters would
  // be a link without the bound, and is none with it; a 2048-character one sits on the edge and stays a link.
  assert.strictEqual(countNodes('[a](' + 'x'.repeat(3000) + ')', 'link'), 0, 'a destination over the cap must not become a link');
  assert.strictEqual(countNodes('[a](' + 'x'.repeat(2048) + ')', 'link'), 1, 'a destination exactly at the cap is still a link');
  assert.strictEqual(countNodes('[a](' + 'x'.repeat(100) + ')', 'link'), 1);
  parseMarkdown('[a]('.repeat(4000)); // the pathological shape still parses to the end (the runner's per-test clock is its only bound)
});

test('H1: checkDocument flags an over-cap doc and does NOT parse it (SIZE-only transitive vector closed — depth is a SEPARATE guard, see doc-too-nested below, board U13/F1)', () => {
  // The proof that it is NOT parsed is the content, not a clock (testing.md Determinism): a leading line that parses to a real finding
  // (a link to a missing anchor) would be reported beside doc-too-large if the over-cap doc were parsed, and is not.
  const control = checkDocument('[x](#nowhere)\n');
  assert.deepStrictEqual(control.map((x) => x.check), ['anchor-missing'], 'the control line is a finding when the doc is parsed');
  const over = '[x](#nowhere)\n' + 'x'.repeat(600 * 1024); // > 512 KB
  const f = checkDocument(over);
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].check, 'doc-too-large');
  // a benign doc just under the cap still parses normally (no false "too large")
  const ok = checkDocument('# Title\n\nnormal content\n');
  assert.ok(!ok.some((x) => x.check === 'doc-too-large'));
});

// --- U13/F1 (CoalBoard audit): parser DoS via blockquote DEPTH, not size ---
// `checkDocument('>'.repeat(8000)+' hi\n')` — an 8,004-byte doc, 0.016x the
// 512 KB cap — threw RangeError pre-fix. RED-FIRST evidence lives in the
// dispatch record + this session's own bisect, not repeated as a live test
// here (re-throwing on purpose in a suite is its own hazard); these tests
// prove the FIXED behavior: the guard fires, degrades safely, and the CLI
// batch survives a crafted doc mixed with real ones.
test('U13/F1: doc-too-nested fires past the container-depth cap, and a benign doc under it is untouched', () => {
  const deep = checkDocument('>'.repeat(8000) + ' hi\n');
  assert.strictEqual(deep.length, 1);
  assert.strictEqual(deep[0].check, 'doc-too-nested');
  // boundary: exactly at the cap is still fine, one past it fires
  assert.ok(!checkDocument('>'.repeat(200) + ' hi\n').some((x) => x.check === 'doc-too-nested'));
  assert.strictEqual(checkDocument('>'.repeat(201) + ' hi\n')[0].check, 'doc-too-nested');
  // pure list INDENTATION (no marker-run) is NOT the vector this guard
  // covers — 200 leading spaces before one single `- item` marker never
  // matches the guard's own {0,3}-leading-space marker recognizer, so it
  // stays silent, correctly (indentation-only depth doesn't hit the
  // super-linear container-matching path this guard exists for)
  const list = '  '.repeat(200) + '- item\n';
  assert.ok(!checkDocument(list).some((x) => x.check === 'doc-too-nested'));
  // LOW-1 (findings-back): the cap's defensibility claim, as a permanent
  // regression — a real 12-level email-quote thread scans clean
  assert.ok(!checkDocument('> '.repeat(12) + 'text\n').some((x) => x.check === 'doc-too-nested'));
});

// --- U13/F1 findings-back (INSPECT-caught): the FIRST guard was anchored to
// a bare leading `>` run only, and was fence-blind. Both are real defects in
// the guard itself, not the parser it protects — H1 (too narrow, the exact
// vector it exists to close was still reachable) and M1 (too broad, cry-
// wolfs on legitimate fenced content and SWALLOWS every other finding in the
// same doc via the early return). RED-FIRST, reproduced against the guard's
// FIRST version before this fix (this session's own measurement, not
// repeated live here — re-triggering a 13s+ hang in a test suite is its own
// hazard): `checkDocument('- ' + '>'.repeat(3000) + ' hi\n')` -> `[]` in
// 278ms; the same shape at 20,000 markers (20,006 bytes, 0.04x MAX_DOC_BYTES)
// -> `[]` in 13,025ms. `checkDocument('```\n' + '>'.repeat(250) + '\n```\n')`
// -> `['doc-too-nested']` on a document that renders perfectly. Both GREEN
// below, against the corrected fence-aware, marker-general guard. ---
test('U13/F1 H1 (findings-back): a list-marker prefix no longer bypasses the container-depth guard', () => {
  // The shape measured at 13s pre-fix. The proof is the verdict, not a clock (testing.md Determinism): the old guard returned [] for it
  // after the full 13s, so exactly one doc-too-nested finding is only possible when the guard short-circuits at the cap.
  const f = checkDocument('- ' + '>'.repeat(20000) + ' hi\n');
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].check, 'doc-too-nested');
  assert.match(f[0].message, /> 200\)/, 'the finding names the cap it was refused at');
});

test('U13/F1 M1 (findings-back): a `>`-heavy fenced code block does not cry-wolf, and a real finding elsewhere in the same doc survives', () => {
  const fenced = '```\n' + '>'.repeat(250) + '\n```\n';
  assert.ok(!checkDocument(fenced).some((x) => x.check === 'doc-too-nested'), 'literal code content, not container markers');
  // the early-return failure mode named in the finding: a false doc-too-
  // nested would have swallowed this file-missing finding too
  const mixed = '```\n' + '>'.repeat(250) + '\n```\n\n[dead link](./nope.md)\n';
  const findings = checkDocument(mixed, { filePath: path.join(FIX, 'probe.md'), root: FIX });
  assert.ok(!findings.some((x) => x.check === 'doc-too-nested'));
  assert.ok(findings.some((x) => x.check === 'file-missing'), 'the real finding after the fence must not be dropped');
});

// T-33 (order 29am): the nesting guard closes a fence as the parser does: a run of the opener's character, at least as
// long, then only spaces and tabs. A line with text after its run is code, not a closer. A tab-led line is indented code.
const DEEP_QUOTES = '> '.repeat(400) + 'q\n';

test('T-33: a fence line with text after its run does not close the fence, so the quotes after it are still counted', () => {
  assert.ok(checkDocument('```\n``` x\n```\n' + DEEP_QUOTES).some((x) => x.check === 'doc-too-nested'));
  assert.ok(checkDocument(DEEP_QUOTES).some((x) => x.check === 'doc-too-nested'), 'control: the same quotes with no fence');
});

test('T-33: a tab-led fence line is indented code, not a fence, so the quotes after it are counted', () => {
  assert.ok(checkDocument('\t```\n' + DEEP_QUOTES).some((x) => x.check === 'doc-too-nested'));
});

test('T-33: a longer run closes the fence, a trailing tab does too, and a shorter run does not', () => {
  assert.ok(checkDocument('```\n````\n' + DEEP_QUOTES).some((x) => x.check === 'doc-too-nested'), 'a longer closer closes');
  assert.ok(checkDocument('```\n```\t\n' + DEEP_QUOTES).some((x) => x.check === 'doc-too-nested'), 'a trailing-tab closer closes');
  assert.ok(!checkDocument('````\n```\n' + DEEP_QUOTES).some((x) => x.check === 'doc-too-nested'), 'a shorter run is literal code');
});

// T-33(b): FENCE_OPEN_RE backtracked over a long backtick run when an interior CR stopped its tail. The line is first in
// the document, and a 300-level quote line after it trips the depth guard, so the time measured is the fence scan alone
// (the parser is not reached). Budget 250 ms; the old scan takes about 3.4 s at 48,000 backticks on the reviewer's box.
test('T-33(b): a long backtick run followed by an interior CR is scanned in linear time (best of 3 under 250 ms)', () => {
  const budgetMs = 250;
  const src = '`'.repeat(48000) + '\rx\n' + '> '.repeat(300) + 'q\n';
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    const f = checkDocument(src);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    assert.ok(f.some((x) => x.check === 'doc-too-nested'));
    if (times[i] > 20 * budgetMs) break; // a run this far past the budget is a fail: stop now, so the assert names it
  }
  assert.ok(Math.min(...times) < budgetMs, `best of ${times.length} = ${Math.min(...times).toFixed(1)} ms, budget ${budgetMs} ms`);
});

// M2 (order 29am bounce 1): a fence opened after a list marker is not a fence the guard can place. Its indented closer is
// not a new opener, and nothing after it is hidden. Each expectation is the parser's own depth over 200 for the shape
// (the reviewer's agreement harness, 12 of 6,000 disagreed before this change).
const DEEP210 = '> '.repeat(210) + 'q\n';
function flaggedAfter(lines) {
  return checkDocument(lines.join('\n') + '\n' + DEEP210).some((x) => x.check === 'doc-too-nested');
}

test('M2: a list-item fence whose indented closer is followed by 210 quote levels is flagged (the parser sees them)', () => {
  assert.ok(flaggedAfter(['- ```', '   ```']));
});

test('M2: the same list-item fence with a line of text before the quotes is flagged', () => {
  assert.ok(flaggedAfter(['- ```', '   ```', 'a']));
});

test('M2: a backtick run in a line before the list item does not change the flag', () => {
  assert.ok(flaggedAfter(['`` `', '- ```', '   ```']));
});

test('M2: an indented tab-led or four-space fence line inside the list item is still flagged', () => {
  assert.ok(flaggedAfter(['- ```', '   ```', '  \t```', '    ```']));
});

// T-117 (32a), a named change: the parser reads a column-0 fence after a closed list item as a NEW root fence, so the quote
// levels after it are code, not nesting. The old assertion (flagged, "an over-report kept on purpose") was wrong under the
// parser's own cap, which is the only depth that counts now. Flipped to silent.
test('M2 (class L, T-117): a column-0 fence after a counted region opens a root fence the parser reads as code: not flagged', () => {
  assert.ok(!flaggedAfter(['- ```', '   ```', '```\r']));
});

// The reviewer's under-report (r46b, the harness's U+2028 document): a column-0 closer-like line after an indented fence.
test('M2 r46b: a column-0 fence after an indented fence and a U+2028 line is counted (flagged)', () => {
  assert.ok(flaggedAfter(['- ```', '```' + String.fromCharCode(32) + String.fromCharCode(8232), '   ```', '````']));
});

// T-117 (32a), a named change: a one-space fence after a list marker opens a ROOT fence (the item closes), which holds the quote
// levels after it as code. The parser builds no nesting there, so the guard must agree: not flagged. Was flagged as an
// over-report kept on purpose; the parser's cap is now the only depth that counts.
test('M2 (T-117): a one-space fence after a list marker opens a root fence the parser reads as code: not flagged', () => {
  assert.ok(!flaggedAfter(['- ```', ' ```']));
});

// M2 r46b (class L): a fence indented under a list item is counted, not skipped, so the nesting after it is never hidden.
test('M2 r46b: a list item, then a fence indented under it, then quote levels: flagged at every size', () => {
  for (const n of [210, 1000]) {
    const s = '- a\n  ```\n' + '> '.repeat(n) + 'q\n';
    assert.ok(checkDocument(s).some((x) => x.check === 'doc-too-nested'), `n=${n}`);
  }
});

test('M2 r46b neighbour: a tilde fence indented under a list item is counted (flagged)', () => {
  assert.ok(flaggedAfter(['- a', '  ~~~']));
});

test('M2 r46b neighbour: a four-space list continuation, then a three-space closer, is counted (flagged)', () => {
  assert.ok(flaggedAfter(['- a', '    ```', '   ```']));
});

test('M2: a tab-led closer at the content column stays inside the item (flagged)', () => {
  assert.ok(flaggedAfter(['- ```', '\t```', 'a']));
});

test('U13/F1: the CLI batch survives a crafted doc between two real files — no lost findings, no empty stdout', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'cl-f1-'));
  try {
    fs.writeFileSync(path.join(dir, 'good.md'), '[dead link](./nope.md)\n');
    fs.writeFileSync(path.join(dir, 'evil.md'), '>'.repeat(8000) + ' hi\n');
    fs.writeFileSync(path.join(dir, 'good2.md'), '[also dead](./nope2.md)\n');
    const r = spawnSync(process.execPath, [CLI, '--json', path.join(dir, 'good.md'), path.join(dir, 'evil.md'), path.join(dir, 'good2.md')], { encoding: 'utf8', env: SANDBOX_ENV });
    assert.notStrictEqual(r.stdout.trim(), '', 'stdout must not be empty — pre-fix this was 0 bytes');
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.length, 3, 'all three files present in the batch, none lost');
    assert.ok(out[0].findings.some((f) => f.check === 'file-missing'), "good.md's real finding survives");
    assert.ok(out[1].findings.some((f) => f.check === 'doc-too-nested'), 'evil.md degrades to a controlled finding, not a crash');
    assert.ok(out[2].findings.some((f) => f.check === 'file-missing'), "good2.md's real finding survives");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- H11 (CoalBoard nasa audit): processEmphasis / angle-dest / backtick were
// still O(N^2) after the beta.3 parseInlineDest fix — a benign-looking emphasis
// doc hung any scan through checkDocument. Guard the LINEAR behavior. ---
test('H11: a dense-emphasis doc (the processEmphasis O(N^2) vector) scans in bounded time', () => {
  // `a*b_c*d_` repeated: every `*`/`_` pair matched, the old code reset the
  // closer index to 0 and array-spliced per match -> O(N^2). Pre-fix wall times
  // measured through checkDocument: 47 KB ~= 2.5 s, 94 KB ~= 3.9 s, 188 KB ~= 26 s,
  // ~500 KB did not finish in 5 min. Linear now (~0.5 s at 188 KB). A 200 KB doc
  // that took ~30 s pre-fix. No wall-clock bound here (testing.md Determinism): the quadratic and the linear
  // algorithm produce the SAME tree, so no assertion on the output can tell them apart, and a clock is the flake the rule bans.
  // What this test pins is that the real parse of the big doc completes (the runner's per-test clock is its only bound) and
  // yields the right structure: every `*b_c*` pair matched, nothing dropped, nothing mis-paired.
  const unit = 'a*b_c*d_';
  const doc = unit.repeat(25000); // ~200 KB, under MAX_DOC_BYTES
  const f = checkDocument(doc);
  assert.ok(!f.some((x) => x.check === 'doc-too-large'), 'the fixture is under the cap (real parse, not short-circuited)');
  assert.deepStrictEqual(f, []);
  assert.strictEqual(countNodes(unit.repeat(5), 'emphasis'), 5, 'the small instance pairs one emphasis per unit');
  assert.strictEqual(countNodes(doc, 'emphasis'), 25000, 'the big instance pairs the same, one emphasis per unit');
});
// (The angle-dest bound and backtick memo are the other two H11 paths; the angle
// bound is guarded functionally in md-ast.test.mjs — a wall-clock guard there is
// theater: the 512 KB cap already held both under ~2 s even while quadratic, so a
// time bound can't tell the fix from the bug. The backtick memo is output-neutral,
// covered by the existing code-span test.)

// --- L2 (CoalBoard nasa audit): binary/corrupted input must not report a false clean bill ---
test('doc-unreadable: a NUL byte flags binary/corrupted input instead of a false "0 findings" clean bill', () => {
  const f = checkDocument('# Title\n\ntext\0more');
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].check, 'doc-unreadable');
  // benign text with no NUL byte still parses normally
  const ok = checkDocument('# Title\n\nnormal content\n');
  assert.ok(!ok.some((x) => x.check === 'doc-unreadable'));
});

// CWK-153: GFM's Tables extension removes the backslash of an escaped pipe in
// a cell BEFORE inline parsing, so it is gone even inside a code span. Both
// body rows must read `a|b` and still have exactly three cells (the escaped
// pipe is content, never a delimiter).
import { walk, textContent } from './md-ast.mjs';

test('table cells: an escaped pipe loses its backslash, in and out of a code span (CWK-153)', () => {
  const src = fs.readFileSync(path.join(FIX, 'table-escaped-pipe.md'), 'utf8');
  const tables = [];
  walk(parseMarkdown(src), (n) => { if (n.type === 'table') tables.push(n); });
  assert.strictEqual(tables.length, 1);
  const rows = tables[0].children.map((r) => r.children.map(textContent));
  assert.deepStrictEqual(rows, [
    ['Form', 'Cell', 'Note'],
    ['code span', 'a|b', 'escaped pipe inside a code span'],
    ['plain', 'a|b', 'escaped pipe outside a code span'],
  ]);
  assert.strictEqual(tables[0].children[1].children[1].children[0].type, 'inlineCode');
  assert.deepStrictEqual(checkDocument(src, { filePath: path.join(FIX, 'table-escaped-pipe.md'), root: FIX }), []);
});

test('table cells: a node ending right before a dropped backslash keeps its own source end (CWK-153)', () => {
  const src = '| h |\n| - |\n| [x](url)\\|tail |\n';
  const links = [];
  walk(parseMarkdown(src), (n) => { if (n.type === 'link') links.push(n); });
  assert.strictEqual(links.length, 1);
  assert.strictEqual(src.slice(links[0].position.start.offset, links[0].position.end.offset), '[x](url)');
});

// --- 16e unit E (Copilot thread 4227330989): the CWK-032 parser-DoS class on the CROSS-FILE path ---
// `anchorsOf` parsed a linked target with only the SIZE cap, so a target nested past MAX_CONTAINER_DEPTH (200) reached `parseMarkdown` unguarded while
// the primary doc got the `doc-too-nested` guard: a one-line link to a hostile file in the repo hung the scan (measured quadratic: a 16000-marker,
// 32 KB target took 5.6 s, a 32000-marker one 26.8 s). The target over the depth cap is left UNCHECKED (null), the same way an over-size one is.
// The deterministic leg first: a deep target used to be PARSED, so its missing anchor was reported (`anchor-missing`); it is now left unchecked.
function linkFixture(t, files) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'cl-xdepth-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  return dir;
}
const NEST = (n) => '> '.repeat(n);
test('16e E: a linked target nested past the depth cap is left unchecked, so no anchor-missing is reported against it (deterministic leg)', (t) => {
  const dir = linkFixture(t, { 'deep.md': '# Deep\n\n' + NEST(300) + 'x\n', 'shallow.md': '# Shallow\n\n' + NEST(3) + 'x\n' });
  const main = path.join(dir, 'main.md');
  const run = (target) => checkDocument('# Main\n\n[d](' + target + '#nope)\n', { filePath: main, root: dir }).filter((f) => f.check === 'anchor-missing');
  assert.strictEqual(run('./shallow.md').length, 1, 'control: a shallow target IS parsed, so its missing anchor is reported (the check is live)');
  assert.strictEqual(run('./deep.md').length, 0, 'a target nested past the cap is not parsed, so nothing is reported against it');
});
test('16e E: a target exactly AT the depth cap is still parsed (the guard is the same strict greater-than the primary doc uses)', (t) => {
  const dir = linkFixture(t, { 'edge.md': '# Edge\n\n' + '>'.repeat(200) + ' x\n' });
  const f = checkDocument('# Main\n\n[d](./edge.md#nope)\n', { filePath: path.join(dir, 'main.md'), root: dir }).filter((x) => x.check === 'anchor-missing');
  assert.strictEqual(f.length, 1, 'depth 200 is not over the cap of 200');
});
// 16e bounce 2 (CodeRabbit t127, the house rule testing.md Determinism: no real clock in a unit test): the timing leg that stood here asserted a wall-clock bound and
// would fail a correct build on a loaded runner. The deterministic leg above already proves the guard (red first); this one keeps the HOSTILE size (the 16000-marker target
// that took 5.6 s to parse) as a second fixture and asserts the same clockless outcome: the target is left unchecked, so nothing is reported against it.
test('16e E: a hostile 16000-marker linked target is left unchecked, so nothing is reported against it (no clock)', (t) => {
  const dir = linkFixture(t, { 'hostile.md': '# Hostile\n\n' + NEST(16000) + 'x\n' });
  const f = checkDocument('# Main\n\n[d](./hostile.md#nope)\n', { filePath: path.join(dir, 'main.md'), root: dir }).filter((x) => x.check === 'anchor-missing');
  assert.strictEqual(f.length, 0, 'a target nested past the cap is not parsed, so no anchor-missing is reported against it');
});

// 29a P1: a backtick fence opener whose info string holds a backtick is not a fence (the parser's own rule), so the nesting guard counts its lines.
test('a backtick opener whose info holds a backtick does not hide 16384 nested quote markers: one doc-too-nested within 100 ms (best of 3)', () => {
  const src = '``` `\n' + '> '.repeat(16384) + 'x\n';
  const times = [];
  let found = [];
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    found = checkDocument(src).filter((f) => f.check === 'doc-too-nested');
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  assert.strictEqual(found.length, 1);
  assert.ok(Math.min(...times) < 100, `best of 3 = ${Math.min(...times).toFixed(1)} ms, budget 100 ms`);
});

// 29c CodeRabbit t225 F1/F7: a CRLF document keeps the \r on every line, and the fence opener must still be read as an opener.
test('a CRLF fenced block holding 201 nested quote markers is code, not a nest: no doc-too-nested, and the bare URL after it is still reported', () => {
  const src = ['```', '> '.repeat(201), '```', '', 'see https://example.com/page', ''].join('\r\n');
  const findings = checkDocument(src);
  assert.strictEqual(findings.some((f) => f.check === 'doc-too-nested'), false, 'a CRLF fence opener was missed, so its contents were counted as nested quote markers');
  assert.strictEqual(findings.some((f) => f.check === 'bare-url'), true, 'the bare URL after the fence was hidden by the false doc-too-nested');
});

// 29c r32 L3: a CR inside a fence-like line is not the end of its line, so the line is not a fence opener (the parser's own rule). The 201 quote markers after it still nest.
test('a CR inside a fence-like line does not open a fence, so 201 nested quote markers after it still give doc-too-nested', () => {
  const findings = checkDocument('```js\rx\n' + '> '.repeat(201) + 'x\n```\n');
  assert.strictEqual(findings.filter((f) => f.check === 'doc-too-nested').length, 1);
});

// Work bounded by the text's size: each raw-HTML shape at the size cap answers inside a child killed at 20 s.
const V1_SIZE_CAP = 512 * 1024;
const v1Rep = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const v1Nest = (n) => {
  const k = Math.floor((n - 13) / 7);
  return '<div>' + String.fromCharCode(10) + '<!'.repeat(k) + '<!---->' + '---->'.repeat(k);
};
const V1_SHAPES = {
  unclosed: (n) => v1Rep('<!--', n),
  nested: v1Nest,
  tail: (n) => '<!--a-->' + v1Rep('<!--', n - 8),
  closed: (n) => v1Rep('<!--a--> ', n),
};
function v1Dir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v1-md-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function v1Env(dir) {
  return { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, TMPDIR: dir, NODE_OPTIONS: '--max-old-space-size=2048' };
}
test('a document at the size cap answers in each raw-HTML shape', (t) => {
  const dir = v1Dir(t);
  const child = path.join(dir, 'check.mjs');
  fs.writeFileSync(child, "import fs from 'node:fs';\nimport { checkDocument } from '" + new URL('./md-checks.mjs', import.meta.url).href + "';\ncheckDocument(fs.readFileSync(process.argv[2], 'utf8'), {});\nprocess.stdout.write('answered\\n');\n");
  for (const [name, make] of Object.entries(V1_SHAPES)) {
    const file = path.join(dir, name + '.md');
    fs.writeFileSync(file, make(V1_SIZE_CAP));
    const run = spawnSync(process.execPath, [child, file], { encoding: 'utf8', timeout: 20000, maxBuffer: 1 << 20, env: v1Env(dir), input: '' });
    assert.equal(run.signal, null, name + ' was killed at 20 s');
    assert.equal(run.status, 0, name + ': ' + run.stderr);
  }
});
