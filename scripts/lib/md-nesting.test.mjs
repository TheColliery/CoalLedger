// T-117 (32a): the nesting guard must agree with the parser. A document the parser builds deeper than the
// cap is refused, and only that document. The guard was a second, approximate parser (a per-line scan of
// fences and markers), so every shape where its line model disagreed with the parser's was a bypass.
// The shape rows are copied from the reviewer's study (scratchpad/32a/r/shapes.mjs); they are not imported,
// because scratchpad is gitignored.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkDocument } from './md-checks.mjs';
import { parseMarkdown, walk } from './md-ast.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MD_CHECKS = pathToFileURL(path.join(here, 'md-checks.mjs')).href;

const BT = '`'.repeat(3);
const TL = '~'.repeat(3);
const BOM = String.fromCharCode(0xfeff);
const U2028 = String.fromCharCode(0x2028);
const q = (n) => '>'.repeat(n) + ' x';
const CAP = 200;

// kind: 'bypass' = must fire; 'control' = must fire; 'silent' = must not fire.
const SHAPES = {
  // controls
  'C1 plain': { kind: 'control', doc: (Q) => `# t\n\n${Q}\n` },
  'C2 closed col-0 fence before': { kind: 'control', doc: (Q) => `${BT}\ncode\n${BT}\n\n${Q}\n` },
  'C3 indented code holding a fence line': { kind: 'control', doc: (Q) => `    ${BT}\n    x\n\n${Q}\n` },
  'C4 blockquote fence, closed inside': { kind: 'control', doc: (Q) => `> ${BT}\n> x\n> ${BT}\n\n${Q}\n` },
  'C5 tab-led fence line (indented code)': { kind: 'control', doc: (Q) => `\t${BT}\n\tx\n\t${BT}\n\n${Q}\n` },
  'C6 backtick in info (not a fence)': { kind: 'control', doc: (Q) => `${BT}a\`b\n${BT}\nmore\n${BT}\n\n${Q}\n` },
  'C7 closer with trailing text (T-33)': { kind: 'control', doc: (Q) => `${BT}\nx\n${BT} y\n${BT}\n\n${Q}\n` },
  'C8 setext then fence': { kind: 'control', doc: (Q) => `Title\n===\n${BT}\nx\n${BT}\n\n${Q}\n` },
  'C9 front matter then fence': { kind: 'control', doc: (Q) => `---\ntitle: x\n---\n${BT}\nx\n${BT}\n\n${Q}\n` },
  'C10 link ref def then fence': { kind: 'control', doc: (Q) => `[a]: ./x.md\n${BT}\nx\n${BT}\n\n${Q}\n` },
  'C11 CRLF fence pair': { kind: 'control', doc: (Q) => `${BT}\r\ncode\r\n${BT}\r\n\r\n${Q}\r\n` },
  'C12 list fence closed in item': { kind: 'control', doc: (Q) => `- a\n\n  ${BT}\n  x\n  ${BT}\n\n${Q}\n` },
  'C13 tab variant of T11': { kind: 'control', doc: (Q) => `- a\n\n\t${BT}\n\tx\n ${BT}\nmore\n${BT}\n\n${Q}\n` },
  // must stay silent
  'Z1 Q inside a closed col-0 fence': { kind: 'silent', doc: (Q) => `${BT}\n${Q}\n${BT}\n` },
  'Z2 Q after an unclosed fence': { kind: 'silent', doc: (Q) => `${BT}\n${Q}\n` },
  'Z3 12-level quote thread': { kind: 'silent', doc: () => `${'>'.repeat(12)} x\n` },
  'Z4 bq fence then lazy text, root fence unclosed': { kind: 'silent', doc: (Q) => `> ${BT}\nfoo\n${BT}\n${Q}\n` },
  'Z5 U+2028 info then unclosed root fence': { kind: 'silent', doc: (Q) => `${BT}${U2028}\nx\n${BT}\n${Q}\n` },
  'Z6 CR-only line ends (one line)': { kind: 'silent', doc: (Q) => `${BT}\rcode\r${BT}\r\r${Q}\r` },
  'Z8 html kind 6 in a list item, col-0 fence leaves the item': { kind: 'silent', doc: (Q) => `- a\n\n  <div>\n${BT}\n\n${Q}\n` },
  // the bypasses (the parser builds depth 201 on Q; the old guard stayed silent)
  'B1 BOM + backtick fence (T23)': { kind: 'bypass', doc: (Q) => `${BOM}${BT}\ncode\n${BT}\n\n${Q}\n` },
  'B1b BOM + tilde fence': { kind: 'bypass', doc: (Q) => `${BOM}${TL}\ncode\n${TL}\n\n${Q}\n` },
  'B1c BOM + fence, CRLF': { kind: 'bypass', doc: (Q) => `${BOM}${BT}\r\ncode\r\n${BT}\r\n\r\n${Q}\r\n` },
  'B1d BOM hides the list: item fence closed by item end': { kind: 'bypass', doc: (Q) => `${BOM}- a\n\n  ${BT}\n  x\nb\n\n${Q}\n` },
  'B2-1a html kind 1 <script>': { kind: 'bypass', doc: (Q) => `<script>\n${BT}\n</script>\n\n${Q}\n` },
  'B2-1b html kind 1 <pre>': { kind: 'bypass', doc: (Q) => `<pre>\n${BT}\n</pre>\n\n${Q}\n` },
  'B2-1c html kind 1 <style>': { kind: 'bypass', doc: (Q) => `<style>\n${BT}\n</style>\n\n${Q}\n` },
  'B2-1d html kind 1 <textarea>': { kind: 'bypass', doc: (Q) => `<textarea>\n${BT}\n</textarea>\n\n${Q}\n` },
  'B2-2 html kind 2 comment': { kind: 'bypass', doc: (Q) => `<!--\n${BT}\n-->\n\n${Q}\n` },
  'B2-3 html kind 3 <? ?>': { kind: 'bypass', doc: (Q) => `<?php\n${BT}\n?>\n\n${Q}\n` },
  'B2-4 html kind 4 <!X >': { kind: 'bypass', doc: (Q) => `<!DOCTYPE\n${BT}\n>\n\n${Q}\n` },
  'B2-5 html kind 5 CDATA': { kind: 'bypass', doc: (Q) => `<![CDATA[\n${BT}\n]]>\n\n${Q}\n` },
  'B2-6 html kind 6 <div> (T12)': { kind: 'bypass', doc: (Q) => `<div>\n${BT}\n\n${Q}\n` },
  'B2-6b html kind 6 <details>, tilde': { kind: 'bypass', doc: (Q) => `<details>\n${TL}\n\n${Q}\n` },
  'B2-7 html kind 7 <x-tag>': { kind: 'bypass', doc: (Q) => `<x-tag>\n${BT}\n\n${Q}\n` },
  'B3 list-item fence, 1-space closer leaves the item (T11)': { kind: 'bypass', doc: (Q) => `- a\n\n  ${BT}\n  code\n ${BT}\nmore\n${BT}\n\n${Q}\n` },
  'B3b ordered item contentCol 3, 2-space closer': { kind: 'bypass', doc: (Q) => `1. a\n\n   ${BT}\n   x\n  ${BT}\nmore\n${BT}\n\n${Q}\n` },
  'B3c T11 with tilde': { kind: 'bypass', doc: (Q) => `- a\n\n  ${TL}\n  code\n ${TL}\nmore\n${TL}\n\n${Q}\n` },
};
const staircase = (d) => Array.from({ length: d }, (_, i) => '  '.repeat(i) + '- x').join('\n') + '\n';
const fires = (src) => checkDocument(src).some((f) => f.check === 'doc-too-nested');

// THE CLASS ROW's truth: the deepest blockquote-or-list-item nesting the parser builds. When the parser refuses
// (the cap is reached), the depth it reached is its own report, so the measure is still the parser's.
function parserDepth(src) {
  try {
    let max = 0;
    walk(parseMarkdown(src), (n, anc) => {
      const d = anc.filter((a) => a.type === 'blockquote' || a.type === 'listItem').length
        + (n.type === 'blockquote' || n.type === 'listItem' ? 1 : 0);
      if (d > max) max = d;
    });
    return max;
  } catch (e) {
    if (e && e.code === 'MD_TOO_NESTED' && Number.isFinite(e.depth)) return e.depth;
    throw e;
  }
}

test('T-117 rows: every bypass row gives exactly one doc-too-nested (the guard and the parser agree)', () => {
  for (const [name, s] of Object.entries(SHAPES)) {
    if (s.kind !== 'bypass') continue;
    const f = checkDocument(s.doc(q(201)));
    assert.deepStrictEqual(f.map((x) => x.check), ['doc-too-nested'], `${name}: exactly one doc-too-nested, nothing else`);
  }
});

test('T-117 rows: the across-line staircase at depth 250 gives exactly one doc-too-nested', () => {
  const f = checkDocument(staircase(250));
  assert.deepStrictEqual(f.map((x) => x.check), ['doc-too-nested'], 'S1 staircase: one doc-too-nested');
});

test('T-117 rows: every control row fires (the guard keeps refusing what it refused)', () => {
  for (const [name, s] of Object.entries(SHAPES)) {
    if (s.kind !== 'control') continue;
    assert.ok(fires(s.doc(q(201))), `${name} must fire`);
  }
});

test('T-117 rows: every silent row does not fire', () => {
  for (const [name, s] of Object.entries(SHAPES)) {
    if (s.kind !== 'silent') continue;
    assert.ok(!fires(s.doc(q(201))), `${name} must stay silent`);
  }
});

test('T-117 Z1: a real finding after the Q-in-a-fence row still survives (the anti-cry-wolf leg)', () => {
  const f = checkDocument(`${BT}\n${q(201)}\n${BT}\n\nsee https://example.com/page\n`);
  assert.ok(!f.some((x) => x.check === 'doc-too-nested'), 'no false doc-too-nested');
  assert.ok(f.some((x) => x.check === 'bare-url'), 'the bare URL after the fence is still reported');
});

test('T-117 Z7: a quote level inside a list-item fence is parsed as code, so it is silent (the class-L over-report is gone)', () => {
  assert.ok(!fires(`- a\n\n  ${BT}\n  ${q(201)}\n  ${BT}\n`), 'the parser builds depth 1 here; the guard must agree');
});

// THE CLASS ROW: a constructive sweep, the cross product of
//   prefix {none, BOM} x context {none, "- a", "1. a", "<div>"} x fence {5 shapes} x line ends {LF, CRLF} x depth {199, 201}
// = 160 documents. For each, the guard fires exactly when the parser builds past the cap.
test('T-117 class row: over the constructive sweep, the guard fires exactly when the parser builds depth above the cap', () => {
  const prefixes = ['', BOM];
  const contexts = ['', '- a\n\n', '1. a\n\n', '<div>\n'];
  const fences = [
    `${BT}\ncode\n${BT}\n`,
    `${TL}\ncode\n${TL}\n`,
    `  ${BT}\n  code\n ${BT}\n`,
    ` ${BT}\n code\n${BT}\n`,
    `${BT}\ncode\n`,
  ];
  const ends = [(s) => s, (s) => s.replace(/\n/g, '\r\n')];
  let n = 0;
  const bad = [];
  for (const p of prefixes) for (const c of contexts) for (const f of fences) for (const e of ends) for (const d of [199, 201]) {
    const doc = e(`${p}${c}${f}\n${q(d)}\n`);
    n++;
    const guard = fires(doc);
    const truth = parserDepth(doc) > CAP;
    if (guard !== truth) bad.push({ p: p.length, c, f: f.slice(0, 12), d, guard, truth });
  }
  assert.strictEqual(n, 160, 'the sweep size is stated');
  assert.deepStrictEqual(bad, [], `disagreements: ${JSON.stringify(bad.slice(0, 5))}`);
});

// THE COST ROWS: B1, B2-6 and B3 at n = 16000, timed in a child with a heap cap and a kill-timeout, best of 3.
// Run in a child so a quadratic parse cannot hold the test runner: a child that is killed is a red, named by its status.
test('T-117 cost: B1, B2-6 and B3 at 16000 markers each take under one second (best of 3, in a child with a heap cap)', () => {
  const code = `
    const { checkDocument } = await import(${JSON.stringify(MD_CHECKS)});
    const q = '>'.repeat(16000) + ' x';
    const shapes = {
      B1: ${JSON.stringify(SHAPES['B1 BOM + backtick fence (T23)'].doc('@@'))},
      B26: ${JSON.stringify(SHAPES['B2-6 html kind 6 <div> (T12)'].doc('@@'))},
      B3: ${JSON.stringify(SHAPES['B3 list-item fence, 1-space closer leaves the item (T11)'].doc('@@'))},
    };
    for (const [name, tpl] of Object.entries(shapes)) {
      const doc = tpl.replace('@@', q);
      const times = [];
      for (let i = 0; i < 3; i++) { const t0 = process.hrtime.bigint(); checkDocument(doc); times.push(Number(process.hrtime.bigint() - t0) / 1e6); }
      console.log(name + ' ' + Math.min(...times).toFixed(1));
    }
  `;
  const r = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.signal, null, `the child was killed (a parse past the 60 s clock): ${r.signal}`);
  assert.strictEqual(r.status, 0, `child exit ${r.status}: ${r.stderr}`);
  for (const line of r.stdout.trim().split('\n')) {
    const [name, ms] = line.split(' ');
    assert.ok(Number(ms) < 1000, `${name}: best of 3 = ${ms} ms, budget 1000 ms`);
  }
});

// THE CROSS-FILE ROW: a linked target holding B2-6 at n = 201 is left unchecked, so no anchor-missing is reported
// against it (the harness is the 16e E leg's: a real file under a root, the link's missing anchor is the probe).
test('T-117 cross-file: a linked target holding B2-6 at depth 201 is left unchecked: no anchor-missing against it', (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'md-nest-x-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'target.md'), '# Target\n\n' + SHAPES['B2-6 html kind 6 <div> (T12)'].doc(q(201)));
  const f = checkDocument('# Main\n\n[t](./target.md#nope)\n', { filePath: path.join(dir, 'main.md'), root: dir });
  assert.strictEqual(f.filter((x) => x.check === 'anchor-missing').length, 0, 'a target past the cap is not parsed, so no anchor-missing');
});

// md-ast must not call the parser's own refusal a parse error for an ordinary deep doc: the typed code is the contract.
test('T-117 contract: parseMarkdown refuses past the cap with err.code MD_TOO_NESTED and the depth it reached', () => {
  let err = null;
  try { parseMarkdown(SHAPES['B2-6 html kind 6 <div> (T12)'].doc(q(201))); } catch (e) { err = e; }
  assert.ok(err, 'parseMarkdown must throw past the cap');
  assert.strictEqual(err.code, 'MD_TOO_NESTED');
  assert.strictEqual(err.depth, CAP + 1, 'the depth reached is the first frame over the cap');
});

