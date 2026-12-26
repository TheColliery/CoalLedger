// md-ast unit tests — the make-or-break component gets the hardest testing.
// Structure fidelity (CommonMark+GFM common cases), inline fidelity, positions,
// multilingual (Thai/CJK) neutrality, and robustness (CRLF/BOM/pathological).
import { test } from 'node:test';
import assert from 'node:assert';
import { parseMarkdown, walk, textContent, githubSlug, makeSlugger } from './md-ast.mjs';

const md = (src) => parseMarkdown(src);
const types = (node) => node.children.map((c) => c.type);
function findAll(root, type) {
  const out = [];
  walk(root, (n) => { if (n.type === type) out.push(n); });
  return out;
}
function first(root, type) {
  return findAll(root, type)[0];
}

// ---------------------------------------------------------------------------
// Block structure
// ---------------------------------------------------------------------------

test('ATX headings: depths 1-6, content, trailing hashes stripped', () => {
  const t = md('# one\n###### six\n## two ##\n####### seven hashes is a paragraph\n');
  const hs = findAll(t, 'heading');
  assert.deepStrictEqual(hs.map((h) => h.depth), [1, 6, 2]);
  assert.strictEqual(textContent(hs[0]), 'one');
  assert.strictEqual(textContent(hs[2]), 'two');
  assert.strictEqual(findAll(t, 'paragraph').length, 1);
});

test('setext headings: = is h1, - is h2, multi-line text joins', () => {
  const t = md('Title line\n===\n\nSub\ntitle\n---\n');
  const hs = findAll(t, 'heading');
  assert.deepStrictEqual(hs.map((h) => h.depth), [1, 2]);
  assert.strictEqual(textContent(hs[0]), 'Title line');
  assert.strictEqual(textContent(hs[1]), 'Sub\ntitle');
});

test('positions: heading line numbers are 1-based and accurate', () => {
  const t = md('para\n\n## head\n\nmore\n');
  const h = first(t, 'heading');
  assert.strictEqual(h.position.start.line, 3);
  assert.strictEqual(h.position.start.column, 1);
});

test('thematic breaks: ***, - - -, ___ ; and they outrank list items', () => {
  const t = md('***\n- - -\n___\n');
  assert.deepStrictEqual(types(t), ['thematicBreak', 'thematicBreak', 'thematicBreak']);
  assert.strictEqual(findAll(t, 'list').length, 0);
});

test('setext dash wins over thematic break under a paragraph', () => {
  const t = md('text\n---\n');
  assert.deepStrictEqual(types(t), ['heading']);
  assert.strictEqual(t.children[0].depth, 2);
});

test('fenced code: lang + meta, verbatim content, no inline parsing inside', () => {
  const t = md('```js meta info\nconst a = "*not em*";\n[not](a-link)\n```\n');
  const c = first(t, 'code');
  assert.strictEqual(c.lang, 'js');
  assert.strictEqual(c.meta, 'meta info');
  assert.strictEqual(c.value, 'const a = "*not em*";\n[not](a-link)');
  assert.strictEqual(findAll(t, 'link').length, 0);
});

test('fenced code: unclosed fence runs to EOF; longer close fence works', () => {
  const t1 = md('```\nnever closed\n');
  assert.strictEqual(first(t1, 'code').value, 'never closed');
  const t2 = md('~~~\nbody\n~~~~~\nafter\n');
  assert.strictEqual(first(t2, 'code').value, 'body');
  assert.strictEqual(findAll(t2, 'paragraph').length, 1);
});

test('backtick fence info may not contain backticks (spec); tilde info may', () => {
  const t = md('``` a`b\nnot a fence open\n');
  assert.strictEqual(findAll(t, 'code').length, 0);
});

test('indented code: 4 spaces, internal blank kept, trailing blanks dropped', () => {
  const t = md('    line1\n\n    line2\n\npara\n');
  const c = first(t, 'code');
  assert.strictEqual(c.lang, null);
  assert.strictEqual(c.value, 'line1\n\nline2');
  assert.strictEqual(findAll(t, 'paragraph').length, 1);
});

test('indented chunk cannot interrupt a paragraph', () => {
  const t = md('para\n    still para\n');
  assert.strictEqual(findAll(t, 'code').length, 0);
  assert.strictEqual(textContent(first(t, 'paragraph')), 'para\nstill para');
});

test('blockquote: nesting and lazy continuation', () => {
  const t = md('> quoted\nlazy line\n\n> outer\n> > inner\n');
  const bqs = findAll(t, 'blockquote');
  assert.strictEqual(bqs.length, 3);
  assert.strictEqual(textContent(first(bqs[0], 'paragraph')), 'quoted\nlazy line');
  assert.strictEqual(textContent(bqs[2]), 'inner'); // depth-first: [first quote, outer, nested]
});

test('lists: bullet nesting by column, ordered start, marker change splits', () => {
  const t = md('- a\n  - a1\n- b\n\n3. three\n4. four\n\n1) paren\n');
  const lists = findAll(t, 'list');
  assert.strictEqual(lists.length, 4); // outer bullet, nested bullet, "3." list, "1)" list
  const outer = lists[0];
  assert.strictEqual(outer.ordered, false);
  assert.strictEqual(outer.children.length, 2);
  const nested = first(outer.children[0], 'list');
  assert.ok(nested, 'nested list sits inside the first item');
  const ord = lists.find((l) => l.ordered && l.start === 3);
  assert.ok(ord, 'ordered list keeps its start number');
  assert.strictEqual(ord.children.length, 2);
});

test('lists: tight by default, loose when a blank separates content', () => {
  const tight = md('- a\n- b\n');
  assert.strictEqual(first(tight, 'list').spread, false);
  const loose = md('- a\n\n- b\n');
  assert.strictEqual(first(loose, 'list').spread, true);
});

test('GFM task list: checked state parsed and marker stripped', () => {
  const t = md('- [x] done\n- [ ] todo\n- plain\n');
  const items = findAll(t, 'listItem');
  assert.deepStrictEqual(items.map((i) => i.checked), [true, false, null]);
  assert.strictEqual(textContent(items[0]), 'done');
});

test('fenced code inside a list item stays in the item', () => {
  const t = md('- item\n\n  ```\n  code here\n  ```\n');
  const item = first(t, 'listItem');
  const code = first(item, 'code');
  assert.ok(code, 'code node inside the item');
  assert.strictEqual(code.value, 'code here');
});

test('interruption rules: bullet interrupts a paragraph, "2." does not', () => {
  const t1 = md('para\n- item\n');
  assert.deepStrictEqual(types(t1), ['paragraph', 'list']);
  const t2 = md('para\n2. not a list\n');
  assert.deepStrictEqual(types(t2), ['paragraph']);
  const t3 = md('para\n1. is a list\n');
  assert.deepStrictEqual(types(t3), ['paragraph', 'list']);
});

test('GFM table: header/rows/align, escaped pipe, boundary pipes', () => {
  const t = md('| a | b |\n| :-- | --: |\n| x \\| y | z |\n');
  const table = first(t, 'table');
  assert.ok(table);
  assert.deepStrictEqual(table.align, ['left', 'right']);
  assert.strictEqual(table.children.length, 2);
  const bodyCells = table.children[1].children;
  assert.strictEqual(bodyCells.length, 2);
  assert.strictEqual(textContent(bodyCells[0]), 'x | y');
});

test('GFM table: ragged rows keep their real cell count in the AST', () => {
  const t = md('| a | b |\n| --- | --- |\n| 1 | 2 | 3 |\n| only |\n');
  const rows = first(t, 'table').children;
  assert.deepStrictEqual(rows.map((r) => r.children.length), [2, 3, 1]);
});

test('not a table: delimiter cell count differs from header', () => {
  const t = md('| a |\n| --- | --- |\n');
  assert.strictEqual(findAll(t, 'table').length, 0);
  assert.strictEqual(findAll(t, 'paragraph').length, 1);
});

test('table ends at a blank line; following text is a paragraph', () => {
  const t = md('| a |\n| --- |\n| 1 |\n\nafter\n');
  assert.strictEqual(first(t, 'table').children.length, 2);
  assert.strictEqual(textContent(findAll(t, 'paragraph')[0]), 'after');
});

test('html block: comment one-liner and div-to-blank, passthrough-flagged', () => {
  const t = md('<!-- a comment -->\n\n<div class="x">\ninside\n</div>\n\npara\n');
  const htmls = findAll(t, 'html');
  assert.strictEqual(htmls.length, 2);
  assert.ok(htmls.every((h) => h.passthrough === true));
  assert.ok(htmls[1].value.includes('inside'));
  assert.strictEqual(findAll(t, 'paragraph').length, 1);
});

test('definitions: collected with title, removed from paragraph, first wins', () => {
  const t = md('[a]: https://one.example "T1"\n[a]: https://two.example\n[b]: ./x.md\n\nuse [a] and [b].\n');
  const defs = findAll(t, 'definition');
  assert.strictEqual(defs.length, 3);
  assert.strictEqual(defs[0].title, 'T1');
  const refs = findAll(t, 'linkReference');
  assert.strictEqual(refs.length, 2, 'shortcut refs resolve because definitions exist');
  assert.strictEqual(findAll(t, 'paragraph').length, 1);
});

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

test('emphasis and strong: *em*, **strong**, nesting', () => {
  const t = md('*em* and **strong** and ***both***\n');
  assert.strictEqual(findAll(t, 'emphasis').length, 2);
  assert.strictEqual(findAll(t, 'strong').length, 2);
});

test('intraword: underscore does NOT emphasize, asterisk does', () => {
  const t1 = md('foo_bar_baz\n');
  assert.strictEqual(findAll(t1, 'emphasis').length, 0);
  assert.strictEqual(textContent(first(t1, 'paragraph')), 'foo_bar_baz');
  const t2 = md('foo*bar*baz\n');
  assert.strictEqual(findAll(t2, 'emphasis').length, 1);
});

test('strikethrough: ~~x~~ pairs, single ~ stays literal', () => {
  const t = md('~~gone~~ and not~this~\n');
  assert.strictEqual(findAll(t, 'delete').length, 1);
  assert.strictEqual(textContent(first(t, 'delete')), 'gone');
  assert.ok(textContent(first(t, 'paragraph')).includes('not~this~'));
});

test('code spans: run matching, embedded backtick, newline to space, unclosed literal', () => {
  const t = md('`simple` and `` a`b `` and `across\nlines` and `unclosed\n');
  const codes = findAll(t, 'inlineCode');
  assert.deepStrictEqual(codes.map((c) => c.value), ['simple', 'a`b', 'across lines']);
  assert.ok(textContent(first(t, 'paragraph')).includes('`unclosed'));
});

test('backslash escapes: \\* literal, \\[ no link', () => {
  const t = md('\\*not em\\* and \\[not a link](x)\n');
  assert.strictEqual(findAll(t, 'emphasis').length, 0);
  assert.strictEqual(findAll(t, 'link').length, 0);
  assert.ok(textContent(first(t, 'paragraph')).includes('*not em*'));
});

test('autolinks: URL and email; a non-scheme <angle> stays literal', () => {
  const t = md('<https://example.com/a> and <user@example.com> and <notalink>\n');
  const links = findAll(t, 'link');
  assert.strictEqual(links.length, 2);
  assert.strictEqual(links[0].url, 'https://example.com/a');
  assert.strictEqual(links[1].url, 'mailto:user@example.com');
});

test('inline links: title, <dest with spaces>, balanced parens in dest', () => {
  const t = md('[a](https://x.example "T") [b](<./with space.md>) [c](https://x.example/p(q)r)\n');
  const links = findAll(t, 'link');
  assert.strictEqual(links[0].title, 'T');
  assert.strictEqual(links[1].url, './with space.md');
  assert.strictEqual(links[2].url, 'https://x.example/p(q)r');
});

test('H11: the <angle-dest> closing-> scan is length-bounded (the O(N^2) `[](<` spam fix)', () => {
  // The unbounded indexOf('>') here re-scanned to EOS on `[](<` spam -> O(N^2).
  // Bounded by MAX_INLINE_DEST (2048) now, matching the non-angle branch: a '>'
  // past the cap is not found, so it is not a valid angle destination. This is a
  // FUNCTIONAL guard (fails on the old unbounded code, which WOULD find the '>').
  const near = md('[x](<' + 'a'.repeat(100) + '>)\n');   // '>' well within the cap
  assert.strictEqual(findAll(near, 'link').length, 1);
  assert.strictEqual(findAll(near, 'link')[0].url, 'a'.repeat(100));
  const far = md('[x](<' + 'a'.repeat(3000) + '>)\n');    // '>' past the 2048 cap
  assert.strictEqual(findAll(far, 'link').length, 0, 'a >2048-char angle dest is not a link (bounded scan)');
});

test('images: alt text flattens nested formatting', () => {
  const t = md('![the *alt* text](./img.png "T")\n');
  const img = first(t, 'image');
  assert.strictEqual(img.url, './img.png');
  assert.strictEqual(img.alt, 'the alt text');
});

test('reference links: full/collapsed/shortcut resolve; undefined full still emits linkReference; undefined shortcut stays prose', () => {
  const src = '[full][def] [collapsed][] [shortcut] [nodef][missing] [plain]\n\n[def]: https://x.example\n[collapsed]: https://y.example\n[shortcut]: https://z.example\n';
  const t = md(src);
  const refs = findAll(t, 'linkReference');
  const ids = refs.map((r) => r.identifier).sort();
  assert.deepStrictEqual(ids, ['collapsed', 'def', 'missing', 'shortcut']);
  assert.ok(textContent(first(t, 'paragraph')).includes('[plain]'), 'undefined bare bracket stays literal prose');
});

test('links do not nest: an outer bracket around a link goes literal', () => {
  const t = md('[outer [inner](https://x.example) tail](https://y.example)\n');
  const links = findAll(t, 'link');
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, 'https://x.example');
});

test('hard breaks (two spaces, backslash) vs soft break', () => {
  const t = md('a  \nb\\\nc\nd\n');
  assert.strictEqual(findAll(t, 'break').length, 2);
  assert.ok(textContent(first(t, 'paragraph')).includes('c\nd'));
});

test('inline positions: link start line/column map back to source', () => {
  const t = md('first\n\ntext [lnk](#x) more\n');
  const link = first(t, 'link');
  assert.strictEqual(link.position.start.line, 3);
  assert.strictEqual(link.position.start.column, 6);
});

// ---------------------------------------------------------------------------
// Multilingual (language-neutral by design)
// ---------------------------------------------------------------------------

test('Thai prose flows intact through paragraphs and emphasis (no char damage)', () => {
  const t = md('ข้อความ **สำคัญ** เด็ก ๆ กับ น้ำ\n');
  const para = first(t, 'paragraph');
  assert.ok(textContent(para).includes('สำคัญ'));
  assert.ok(textContent(para).includes('ำ'), 'U+0E33 preserved as-is');
  assert.strictEqual(findAll(t, 'strong').length, 1);
});

test('Thai and CJK heading slugs: Unicode letters/marks kept, punctuation stripped', () => {
  assert.strictEqual(githubSlug('การติดตั้ง'), 'การติดตั้ง');
  assert.strictEqual(githubSlug('中文标题'), '中文标题');
  assert.strictEqual(githubSlug('Hello, World! (v2)'), 'hello-world-v2');
  assert.strictEqual(githubSlug('Keep _under_ and-dash'), 'keep-_under_-and-dash');
});

test('slugger dedupes repeats GitHub-style (-1, -2)', () => {
  const s = makeSlugger();
  assert.strictEqual(s.slug('Repeated'), 'repeated');
  assert.strictEqual(s.slug('Repeated'), 'repeated-1');
  assert.strictEqual(s.slug('Repeated'), 'repeated-2');
});

test('textContent strips formatting: code spans, emphasis, image alt', () => {
  const t = md('## Heading with `code` and *emphasis* and ![alt bit](./x.png)\n');
  assert.strictEqual(textContent(first(t, 'heading')), 'Heading with code and emphasis and alt bit');
});

// ---------------------------------------------------------------------------
// Robustness
// ---------------------------------------------------------------------------

test('CRLF input: same tree, correct line numbers', () => {
  const t = md('# h\r\n\r\npara\r\n');
  assert.deepStrictEqual(types(t), ['heading', 'paragraph']);
  assert.strictEqual(first(t, 'paragraph').position.start.line, 3);
  assert.strictEqual(textContent(first(t, 'paragraph')), 'para');
});

test('BOM is stripped', () => {
  const t = md('﻿# h\n');
  assert.strictEqual(first(t, 'heading').depth, 1);
  assert.strictEqual(textContent(first(t, 'heading')), 'h');
});

test('empty and whitespace-only documents parse to an empty root', () => {
  assert.deepStrictEqual(md('').children, []);
  assert.deepStrictEqual(md('  \n\t\n').children, []);
});

test('deep blockquote nesting (past the measured stack-overflow floor) does not crash the tree walk', () => {
  // board U13/F1: the OLD version of this test fed only 4 nesting levels
  // ("quote > list > quote > code") and called it "pathological" — it never
  // came close to a real failure depth, and its passing green is exactly
  // what made the hole look covered (the room's own md-checks.mjs shipped
  // "parser-DoS root fix" / "never throws" comments this same round proved
  // false). Measured live: a bare `>`-marker run throws RangeError from
  // walk()'s own recursion somewhere between ~4,000 and ~5,050 nested
  // levels (varies by environment — a separate measurement put the floor at
  // ~4,000). 6,000 is comfortably past BOTH observed floors.
  // RED-FIRST: run against walk()'s PRE-FIX recursive form (one call frame
  // per tree level) — 6,000 threw `RangeError: Maximum call stack size
  // exceeded`, reproduced live before this fix landed. walk() is now
  // iterative (explicit stack, not recursive) and this passes GREEN.
  // Scope, stated honestly: this only proves the low-level parser no longer
  // CRASHES on the shape that used to — it does NOT prove the work is fast
  // (measured separately: deep nesting still goes super-linear in CPU time).
  // Real DoS PREVENTION — refusing to even attempt the work — is
  // md-checks.mjs's job; see md-checks.test.mjs's doc-too-nested tests.
  // T-117 (32a), a named change: the premise above ("the parser builds 6000 levels, and the walk must not overflow") is gone.
  // The parser now refuses past MAX_CONTAINER_DEPTH (200) with a typed MD_TOO_NESTED before it builds anything, so the walk
  // never sees a deep tree. The property this test guards is unchanged: no RangeError escapes, and the refusal is typed.
  assert.throws(() => md('>'.repeat(6000) + ' hi\n'), (e) => e.code === 'MD_TOO_NESTED' && e.depth === 201);
});

test('unbalanced emphasis and brackets stay literal without hanging', () => {
  const t = md('***a **b *c [d ![e `f\n');
  assert.strictEqual(t.children.length, 1);
  assert.ok(textContent(t.children[0]).length > 0);
});

// CONFORMANCE LOCK (CodeQL js/bad-tag-filter #22, adjudicated FALSE POSITIVE
// 2026-07-25). That query targets HTML sanitizers, which must match the BROWSER
// (WHATWG) tokenizer where `--!>` closes a comment. This is a CommonMark parser,
// and CommonMark 0.31.2 does NOT recognize `--!>`:
//   - HTML block type 2 — "Start condition: line begins with `<!--`.
//     End condition: line contains the string `-->`."          (spec.txt:2374-2375)
//   - inline HTML comment — "`<!--`, a string of characters not
//     including the string `-->`, and `-->`"                    (spec.txt:8986-8988)
//   - the literal `--!>` appears ZERO times in the whole spec.
// So swallowing the remainder of the document after an unterminated comment is
// SPEC-MANDATED and matches GitHub. "Fixing" the alert by ending the comment at
// `--!>` would DIVERGE from that parse — we would report markdown findings on
// content GitHub does not parse as markdown, i.e. manufacture the cry-wolf class
// this engine exists to avoid. (How a browser ultimately RENDERS that trailing
// text is a separate, unverified question — WHATWG does close a comment at
// `--!>`, so it may well be visible literal text. The decision holds either way:
// under both readings the content is not structured markdown.)
// This test fails if anyone applies that wrong fix.
test('CommonMark conformance: `--!>` does NOT end an HTML comment block (spec 0.31.2 type 2)', () => {
  const blocks = (src) => md(src).children.map((n) => n.type);
  // Control: a real `-->` ends the block, the rest of the doc is visible.
  assert.deepStrictEqual(blocks('<!-- x -->\n\n# H\n\npara\n'), ['html', 'heading', 'paragraph']);
  // `--!>` is NOT an end condition -> one html block to end of document.
  assert.deepStrictEqual(blocks('<!-- x --!>\n\n# H\n\npara\n'), ['html']);
  // The spec's own type-2 examples, verbatim (spec.txt examples 148 + 150).
  assert.deepStrictEqual(blocks('<!-- foo -->*bar*\n*baz*\n'), ['html', 'paragraph']);
  assert.deepStrictEqual(blocks('<!-- Foo\n\nbar\n   baz -->\nokay\n'), ['html', 'paragraph']);
});

// 29am T-34: the ATX heading and the trailing-space trim are read by scans, not backtracking matches. Every result here is
// the parser's output before the change, and the scans must keep it. CR and TAB are built from char codes.
const CR34 = String.fromCharCode(13);
const TAB34 = String.fromCharCode(9);
const NL34 = String.fromCharCode(10);
function headingOf(src) {
  let out = 'none';
  walk(parseMarkdown(src), (n) => { if (n.type === 'heading') out = `${n.depth}:${textContent(n)}`; });
  return out;
}
function breaksOf(src) {
  let c = 0;
  walk(parseMarkdown(src), (n) => { if (n.type === 'break') c++; });
  return c;
}

test('T-34: ATX heading results are unchanged by the scan (depth, text, and the non-heading cases)', () => {
  const cases = [
    ['# a\n', '1:a'], ['#\n', '1:'], ['# \n', '1:'], ['#' + TAB34 + '\n', '1:'], ['#' + TAB34 + 'x\n', '1:x'],
    ['# a #\n', '1:a'], ['# a##\n', '1:a##'], ['# a#\n', '1:a#'], ['#a\n', 'none'], ['####### x\n', 'none'],
    ['# a   \n', '1:a'], ['# a' + TAB34 + TAB34 + '\n', '1:a'], ['# a # b\n', '1:a # b'], ['# #\n', '1:'],
    ['### ##\n', '3:'], ['#    ' + CR34 + 'x\n', 'none'], ['# a' + CR34 + 'b\n', 'none'], ['  # x\n', '1:x'],
    ['    # x\n', 'none'], ['#' + String.fromCharCode(160) + 'x\n', 'none'],
  ];
  for (const [src, want] of cases) assert.strictEqual(headingOf(src), want, JSON.stringify(src));
});

test('T-34: trailing-space trim keeps the hard-break rule: two or more spaces break, one space does not', () => {
  assert.strictEqual(breaksOf('a \n' + 'b\n'), 0);
  assert.strictEqual(breaksOf('a  ' + NL34 + 'b\n'), 1);
  assert.strictEqual(breaksOf('a   ' + NL34 + 'b\n'), 1);
  assert.strictEqual(parseMarkdown('a' + TAB34 + TAB34 + NL34 + 'b\n').children[0].children.map((c) => c.value).join(''), 'a' + TAB34 + TAB34 + NL34 + 'b', 'tabs are not trimmed');
});

// T-34 timing witnesses (order 29am): the old shapes are quadratic. Measured on the reviewer's box before the change:
// the ATX heading with an interior CR takes about 3.4 s at 64,000 spaces, the 64,000-space paragraph line about 4 s
// (a regex over the whole buffer, once per call). A 250 ms budget is at least 10x below both; linear is a few ms.
test('T-34: an ATX heading with 64,000 spaces and an interior CR is scanned in linear time (best of 3 under 250 ms)', () => {
  const budgetMs = 250;
  const src = '#' + ' '.repeat(64000) + CR34 + 'x\n';
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    assert.strictEqual(headingOf(src), 'none');
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (times[i] > 20 * budgetMs) break;
  }
  assert.ok(Math.min(...times) < budgetMs, `best of ${times.length} = ${Math.min(...times).toFixed(1)} ms, budget ${budgetMs} ms`);
});

test('T-34: a paragraph line with 64,000 inner spaces is trimmed in linear time (best of 3 under 250 ms)', () => {
  const budgetMs = 250;
  // a second line is needed: the trim runs at a line break, and the last line's newline is not one
  const src = 'a' + ' '.repeat(64000) + 'b\nc\n';
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    const text = textContent(parseMarkdown(src).children[0]);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    assert.strictEqual(text, 'a' + ' '.repeat(64000) + 'b\nc');
    if (times[i] > 20 * budgetMs) break;
  }
  assert.ok(Math.min(...times) < budgetMs, `best of ${times.length} = ${Math.min(...times).toFixed(1)} ms, budget ${budgetMs} ms`);
});

// 29am M1 (T-39): the parser's fence opener is read by a scan, as the guard's is. The regex it replaces backtracked over a
// fence run followed by an interior CR. Budget 250 ms; the old parse takes several seconds at 64,000 characters here.
function fenceRunWitness(ch) {
  const budgetMs = 250;
  const src = ch.repeat(64000) + CR34 + 'x\n';
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    parseMarkdown(src);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (times[i] > 20 * budgetMs) break; // a run this far past the budget is a fail: stop now, so the assert names it
  }
  assert.ok(Math.min(...times) < budgetMs, `best of ${times.length} = ${Math.min(...times).toFixed(1)} ms, budget ${budgetMs} ms`);
}
test('T-39: a backtick run of 64,000 followed by an interior CR parses in linear time (best of 3 under 250 ms)', () => fenceRunWitness('`'));
test('T-39: a tilde run of 64,000 followed by an interior CR parses in linear time (best of 3 under 250 ms)', () => fenceRunWitness('~'));

// 29a P2: the ATX heading match is linear; the heading text is unchanged at 128 KiB.
// Budget 500 ms, sized against the venue (order 29aa bounce 3). Linear best of 3 on this input: 6.1 ms plain, 32.4 ms
// under --experimental-test-coverage (local), 51.0 ms on the CI coverage leg (run 41371928632, which the old 50 ms
// budget failed). The quadratic shape: the pre-fix parser (commit 6113610^) took 43,190 ms on this input (one run, heap
// cap 2048 MB). 500 ms is 9.8x above the CI coverage leg and 86x below the quadratic run.
test('an ATX heading of 128 KiB of inner spaces parses within 500 ms (best of 3) with its text intact', () => {
  const n = 128 * 1024 - 4;
  const src = '# a' + ' '.repeat(n) + 'b';
  const BUDGET_MS = 500;
  const times = [];
  let text = '';
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    const h = parseMarkdown(src).children.find((c) => c.type === 'heading');
    text = textContent(h);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (times[i] > 20 * BUDGET_MS) break; // a run this far past the budget is a fail: stop now, so the assert names it inside the time cap
  }
  assert.strictEqual(text, 'a' + ' '.repeat(n) + 'b');
  assert.ok(Math.min(...times) < BUDGET_MS, `best of ${times.length} = ${Math.min(...times).toFixed(1)} ms, budget ${BUDGET_MS} ms`);
});

// 29a P2 regression leg at the same size: look-alike closing runs that do not end the heading keep all of their text.
test('an ATX heading of look-alike closing runs at 128 KiB keeps its whole text', () => {
  const src = '# a' + ' #a'.repeat(43690);
  const h = parseMarkdown(src).children.find((c) => c.type === 'heading');
  assert.strictEqual(textContent(h), 'a' + ' #a'.repeat(43690));
});

// 29a INSPECT r29 MEDIUM-1: an ATX heading's trailing spaces, tabs and closing hashes are not part of its text.
test('an ATX heading\'s trailing spaces, tabs and closing hashes are not part of its text', () => {
  const heads = findAll(parseMarkdown('# foo   \n## bar\t\t##  \n### baz #\n'), 'heading');
  assert.deepStrictEqual(heads.map((h) => textContent(h)), ['foo', 'bar', 'baz']);
});

// Raw HTML: a count of pattern calls, never a clock; and what must stay parsed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { collectAnchors as v1Anchors } from './md-checks.mjs';
function v1Dir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v1-ast-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function v1Env(dir) {
  return { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, TMPDIR: dir, NODE_OPTIONS: '--max-old-space-size=2048' };
}
function v1Html(src) {
  const out = [];
  walk(parseMarkdown(src), (n) => { if (n.type === 'html') out.push(n.value); });
  return out;
}
test('raw HTML in a document costs at most four pattern calls in each arm', (t) => {
  const dir = v1Dir(t);
  const child = path.join(dir, 'count.mjs');
  fs.writeFileSync(child, "import { parseMarkdown, walk } from '" + new URL('./md-ast.mjs', import.meta.url).href + "';\n" +
    "const origExec = RegExp.prototype.exec;\nlet calls = 0;\n" +
    "RegExp.prototype.exec = function (s) { if (this.source.includes('CDATA')) calls++; return origExec.call(this, s); };\n" +
    "const arms = ['<!--x ', '<?x ', '<!Ax ', '<![CDATA[x '];\nconst out = [];\n" +
    "for (const unit of arms) {\n  calls = 0;\n  const ast = parseMarkdown('x ' + unit.repeat(2000) + (unit === '<!Ax ' ? '' : '>'));\n  let html = 0;\n  walk(ast, (n) => { if (n.type === 'html') html++; });\n  out.push([calls, html]);\n}\n" +
    "process.stdout.write(JSON.stringify(out) + '\\n');\n");
  const run = spawnSync(process.execPath, [child], { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 20, env: v1Env(dir), input: '' });
  assert.equal(run.status, 0, run.stderr);
  const counts = JSON.parse(run.stdout.trim());
  for (const [calls, html] of counts) {
    assert.ok(calls <= 4, 'pattern calls in one arm: ' + calls);
    assert.equal(html, 0);
  }
});
test('a comment, a processing instruction, a declaration and a CDATA with closers parse as raw HTML', () => {
  assert.equal(v1Html('a <!-- c --> b <?p x?> c <!Ab> d <![CDATA[e]]> f').length, 4);
});
test('a closer-less opener of one arm leaves the comment after it parsed', () => {
  assert.ok(v1Html('x <?unclosed a <!-- c --> b').some((v) => v.startsWith('<!--')));
});
test('a closer-less opener is plain text', () => {
  assert.equal(v1Html('a <!-- b').length, 0);
});
test('an id inside a comment is no anchor, an id after one is', () => {
  const anchors = v1Anchors(parseMarkdown('<!-- id="gone" -->\n\n<a id="kept"></a>\n'));
  assert.ok(anchors.has('kept'));
  assert.ok(!anchors.has('gone'));
});
test('a comment that closes at once inside another leaves no residue', () => {
  const anchors = v1Anchors(parseMarkdown('<!--<!---->-->\n\n<a id="after"></a>\n'));
  assert.ok(anchors.has('after'));
});
test('an id inside a comment nested twelve deep is no anchor', () => {
  let inner = '<!---->';
  for (let i = 0; i < 12; i++) inner = '<!-' + inner + '- id="deep" -->';
  const anchors = v1Anchors(parseMarkdown('<div>\n' + inner + '\n\n<a id="after"></a>\n'));
  assert.ok(anchors.has('after'));
  assert.ok(!anchors.has('deep'));
});
