// CWK-101 -- doc-quality's SECOND mechanical engine (after emdash.mjs):
// language-mechanics rules keyed on SCRIPT RANGE, never on a doc's declared
// language. The design shipped with ZH (r34); R14 adds EN, JA and KO, one
// unit each (EN, JA and KO below). CLDR/TH join later -- per the CWK-101 design record (a
// room-internal working note, not a tracked file this header can point at).
// Disagree with THIS header and this header wins: it is the tracked,
// load-bearing contract.
//
// PREMISE, stated so nobody widens the wrong file: at the time this shipped,
// CoalLedger had NO Thai mechanics engine and NO Thai mechanics test. The
// Thai checker a reader may remember is `check-thai.mjs`, OUTSIDE this
// series (the thai-writing skill) -- SHAPE borrowed (RULES table · CHECKS ·
// markdown-aware checkText · --plain/--json CLI), rules never pasted: every
// rule here is re-derived from ITS OWN cited authority.
//
// A RULE WITH NO AUTHORITY DOES NOT SHIP (THE FORMAL STANDARD doctrine): the
// `authority` field on every RULES entry names the standard + clause it
// enforces, so a house guess never wears a standard's label.
//
// SEVERITY is the DETECTOR's confidence (error = objectively wrong under the
// named authority; warn/info = judgment-shaped), mapped to CONFIRMED/
// SUSPECTED by the caller -- the REPORT's severity is still judged by
// context, never mechanically (the suite's own "severity NEVER mechanical"
// law). This field is not that judgment.
//
// SCRIPT DETECTION IS PER-LINE, NOT PER-DOCUMENT: Han is shared by ZH and
// JA, so a line carrying any Kana resolves 'ja'; Han with no Kana resolves
// 'zh'. THE ONE NAMED AMBIGUITY: an all-Kanji JA sentence (no Kana at all)
// misclassifies as 'zh' -- bounded, because the ZH rules below are ALSO
// violations under JLReq (Japanese punctuation is full-width too), so a
// misread JA line still produces a TRUE finding, merely under the wrong
// authority. A Kana-bearing line is JA-classified and NEVER fires a
// zh-* rule (the JA ruleset that would cover it does not exist yet).
//
// A SECOND AMBIGUITY, CLOSED not bounded (HIGH-1, r34 INSPECT): Hangul
// (Korean) can carry Hanja (Han characters) alongside native Hangul on the
// same line, and 한글 맞춤법's own punctuation uses ASCII `,` correctly --
// GB/T 15834-2011 §1 scopes itself to 汉语的书面语 (Chinese written
// language), so a Korean line is OUTSIDE the standard entirely, not merely
// a different dialect of it. RULED: any Hangul on the line VETOES 'zh', the
// identical mechanism as the Kana veto above, checked in classifyLine()
// BEFORE the Han test -- never a majority-script count (this is a
// CONFIRMED-severity rule in an anti-cry-wolf suite; precision over recall,
// YAGNI on the heuristic). THE PRICE: a ZH line carrying one Hangul name
// now misses (see the recall-gaps list below).
//
// A THIRD, NAMED BOUNDED MISREAD (LOW-2, r34 INSPECT): Traditional Chinese
// text (Taiwan/HK) resolves 'zh' and is reported under GB/T 15834-2011 --
// the PRC national standard. The finding is TRUE in substance (Taiwan's own
// 重訂標點符號手冊 also uses full-width point marks placed the same way),
// but the authority label is the wrong standard, the same shape as the
// all-Kanji JA misread above. Not fixed this round: a Traditional-vs-
// Simplified Han split (and a second authority table for it) is a future
// unit's work, not this exemplar's.
//
// RECALL GAPS -- named, not hidden (LOW-3, r34 INSPECT). None of these is a
// false claim; each reads 0 and is DELIBERATELY not covered by this round's
// two rules:
//   - an ASCII comma immediately followed by a SPACE (`你好, 再见`) -- the
//     lookahead requires a Han character immediately after the punct
//   - a ZH line carrying one Katakana loanword, or U+30FB `・` (JLReq's own
//     interpunct) -- the whole line resolves 'ja' per the veto above,
//     suppressing every zh-* finding on it
//   - a ZH line carrying one Hangul word/name -- the same veto, KO side
//   - U+3000 (ideographic space) or a tab before a full-width point mark --
//     ZH_SPACE_BEFORE_PUNCT_RE matches only the ASCII space run
//
// CLI EXIT CONTRACT, load-bearing (r32 paid for this once already):
// exit 0 on a findings run -- exactly md-checks.mjs's shape, so a skill
// reads the summary/--json, never the exit code. exit 1 ONLY on an
// unreadable file or an internal crash. Any CI wrapper tests the summary
// line, never the exit code, the same lesson link-check.yml already learned.
//
// BUILD-ONLY, generated into doc-quality's own skill folder from this ONE
// source -- the emdash.mjs shape (see build-plugin.mjs's GENERATED map +
// BUILD_ONLY_LIB_NAMES), never a second hand-tracked copy. Standalone by
// design (no cross-import of emdash.mjs or any sibling engine): doc-quality
// ships two independent, self-contained engines side by side, the same way
// doc-structure's md-ast.mjs/md-checks.mjs pair is its OWN independent unit.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRepoFileBounded, docReadRoot, docReadError, readRunList, runListLine, listPathCli, selfCommand, MAX_DOC_BYTES } from './repo-fs.mjs';

// ---------------------------------------------------------------------------
// Script ranges (CWK-101-DESIGN §2) -- detection by CODEPOINT, never by a
// file's declared language.
// ---------------------------------------------------------------------------
const HAN_RE = /[一-鿿㐀-䶿]/;
const KANA_RE = /[぀-ゟ゠-ヿ]/;
const HANGUL_RE = /[가-힯ᄀ-ᇿ㄰-㆏]/;
const THAI_RE = /[฀-๿]/;
const LATIN_RE = /[A-Za-z]/;

// Resolve ONE line's script, post-masking (a code span's own script must
// never influence the surrounding prose's classification): any Kana => 'ja'
// (Han-shared ambiguity resolved toward JA); any Hangul => 'ko' (HIGH-1,
// r34 INSPECT -- the identical veto, checked BEFORE Han: a Korean sentence
// writing a place name in Hanja is outside GB/T 15834-2011's own §1 scope,
// 汉语的书面语, so letting Han win there is a false positive, not a bounded
// misread); Han with neither Kana nor Hangul => 'zh'; else Thai => 'th',
// else Latin letters alone => 'en' (R14), else null (no script of interest).
//
// RULED (design question the reviewer raised): VETO, never a majority-
// script count. This is a CONFIRMED-severity rule in a suite whose thesis
// is anti-cry-wolf -- precision beats recall, and "majority script" is a
// heuristic with its own edge cases (YAGNI). THE PRICE, named rather than
// hidden: a ZH line carrying one Katakana loanword or one Hangul name now
// MISSES -- see LOW-3 in the header below.
function classifyLine(line) {
  if (KANA_RE.test(line)) return 'ja';
  if (HANGUL_RE.test(line)) return 'ko';
  if (HAN_RE.test(line)) return 'zh';
  if (THAI_RE.test(line)) return 'th';
  // R14 EN: a line with Latin letters and NONE of the scripts above. Checked LAST, so any CJK/Hangul/Thai
  // character vetoes it (a mixed line belongs to the other script's table, never to EN).
  if (LATIN_RE.test(line)) return 'en';
  return null;
}

// ---------------------------------------------------------------------------
// RULES -- the tracked, load-bearing table (CWK-101-DESIGN's own working
// copy is a RECORD; this header + this table are the CONTRACT).
// ---------------------------------------------------------------------------
export const RULES = {
  'zh-halfwidth-punct': {
    id: 'zh-halfwidth-punct',
    script: 'zh',
    severity: 'error',
    description: 'an ASCII , ; : ? ! with a Han character on both sides (no Kana on the line) -- Chinese uses the full-width point mark',
    // LOW-1 (r34 INSPECT), completed against the primary text directly
    // (people.ubuntu.com mirror of GB/T 15834-2011, re-fetched and quoted
    // raw, never copied from a paraphrase): the FORM clause differs per
    // character -- §4.4.2 (逗号的形式是"，"), §4.6.2 (分号的形式是"；"),
    // §4.7.2 (冒号的形式是"："), §4.2.2 (问号的形式是"？"), §4.3.2
    // (叹号的形式是"！") -- and PLACEMENT is TWO separate clauses, not one:
    // §5.1.1 covers only 句号、逗号、顿号、分号、冒号 (period/comma/dun-mark/
    // semicolon/colon); §5.1.2 covers 问号、叹号 (question/exclamation mark)
    // on its own, the same rule restated for a different character set.
    authority: 'GB/T 15834-2011《标点符号用法》-- forms: §4.4.2 (，), §4.6.2 (；), §4.7.2 (：), §4.2.2 (？), §4.3.2 (！); placement: §5.1.1 (，；： -- 置于相应文字之后，占一个字位置) and §5.1.2 (？！ -- the identical rule, a separate clause)',
  },
  'zh-space-before-punct': {
    id: 'zh-space-before-punct',
    script: 'zh',
    severity: 'error',
    description: 'one or more spaces between a Han character and a following full-width point mark ，。、；：？！',
    // LOW-1: the same two-clause split as above -- ，。、；： under §5.1.1,
    // ？！ under §5.1.2, never folded into one citation.
    authority: 'GB/T 15834-2011《标点符号用法》§5.1.1 (句号、逗号、顿号、分号、冒号均置于相应文字之后，占一个字位置 -- covers 。，、；：) and §5.1.2 (问号、叹号均置于相应文字之后，占一个字位置 -- covers ？！, a separate clause)',
  },

  // R14 EN. ONE rule: the authority states exactly one mechanical spacing clause. Microsoft Writing Style Guide,
  // "Periods" (learn.microsoft.com/en-us/style-guide/punctuation/periods, page updated 2026-07-06, read 2026-10-02):
  // "End all sentences with a period, even if they're only two words. Put one space, not two, after a period."
  // A vendor guideline, not a multi-party standard (AGENTS.md THE PRECEDENCE OF STANDARDS), so severity is 'warn'
  // (SUSPECTED), never 'error'. WHAT DID NOT SHIP, and why (a rule with no verified authority does not ship):
  // (a) mixed straight/curly quotation marks in one document: the Microsoft page says "In most content, use
  // straight quotation marks" and states no consistency clause; the Chicago Manual of Style is paywalled and was
  // NOT read, so no Chicago clause is cited anywhere here. (b) a doubled space that does NOT follow a period: outside
  // the clause, a recall gap named by a test. (c) the spaced/unspaced em dash: already its own engine, emdash.mjs.
  // R14 KO. Authority (read 2026-10-02, the saved PDF text of korean.go.kr/nkview/nklife/2014_4/24_0413.pdf): 새국어생활 제24권
  // 제4호 (2014 겨울), [부록] <한글 맞춤법> 부분 개정안(문장 부호), the National Institute of Korean Language's own journal
  // printing the 2014 revision of the 문장 부호 appendix. It names each mark with its ASCII-shaped form: 1. 마침표( . ),
  // 2. 물음표(?), 3. 느낌표(!), 4. 쉼표( , ), 6. 쌍점( : ). So a full-width ， ． ？ ！ ： standing beside Hangul is the leak
  // (the inverse of the ZH table). Only those five forms are flagged. NOT flagged, named: 。 and 、 -- the text read names no
  // such form either way (a secondary news report says the 2014 revision dropped the vertical-writing 고리점/모점, NOT read
  // at the primary: ⚠️ unverified, check the notice itself), so no clause supports calling them a leak; and ； / （ ）
  // (no clause read for them). The mark must touch a Hangul character (before or after): a full-width mark between two
  // Latin words on a Korean line is not a Korean-text leak.
  'ko-fullwidth-punct': {
    id: 'ko-fullwidth-punct',
    script: 'ko',
    severity: 'error',
    description: 'a full-width comma ， period ． question mark ？ exclamation mark ！ or colon ： directly beside Hangul -- Korean text uses the ASCII forms . , ? ! :',
    authority: '새국어생활 제24권 제4호 (2014 겨울), [부록] <한글 맞춤법> 부분 개정안(문장 부호): 1. 마침표( . ), 2. 물음표(?), 3. 느낌표(!), 4. 쉼표( , ), 6. 쌍점( : ) -- the revised appendix names each mark in its ASCII-shaped form',
  },

  // R14 JA. Authority (read 2026-10-02, the saved PDF text of jtf.jp/pdf/jtf_style_guide.pdf): JTF Japanese Standard Style
  // Guide (translation use), 4.0 edition, 2026-07-25, Japan Translation Federation. 1.2.1 句点（。）と読点（、）: "句読点には
  // 全角の「、」と「。」を使います。和文の句読点としてピリオド（.）とカンマ（,）を使用しません。" 1.2.2 keeps the ASCII forms
  // where a Latin proper noun or a number carries them ("785,105", "12.5", "The Ministry of Economy, Trade and Industry"), so
  // a mark is flagged only when a Japanese character stands directly before it. 2.3.1.2 全角文字どうし: "原則として、全角
  // 文字どうしの間にスペースを入れません。カタカナ複合語の場合は「2.1.7 カタカナ複合語」を参照" -- so a space between
  // two KATAKANA is left alone (2.1.7 governs it); 2.3.1.1 (full-width beside half-width) is a separate clause and is NOT
  // enforced here, since it is the more taste-shaped half. JTF is an industry-association guide, not a national or
  // multi-party standard: the guide itself lists other style guides that keep ，． (its comparison table), so the full-width
  // comma/period and the space rule are 'warn'; the ASCII , . leak is 'error' because the guide states it as a prohibition.
  // Not enforced: the W3C JLReq note (cited at r34) was not re-read for this unit.
  'ja-halfwidth-punct': {
    id: 'ja-halfwidth-punct',
    script: 'ja',
    severity: 'error',
    description: 'an ASCII , or . directly after a Japanese character (before more Japanese, a space or the line end) -- Japanese text uses 、 and 。',
    authority: 'JTF Japanese Standard Style Guide (translation use) 4.0, 2026-07-25, 1.2.1: 句読点には全角の「、」と「。」を使います。和文の句読点としてピリオド（.）とカンマ（,）を使用しません。 (1.2.2 keeps the ASCII forms inside Latin proper nouns and numbers)',
  },
  'ja-fullwidth-comma-period': {
    id: 'ja-fullwidth-comma-period',
    script: 'ja',
    severity: 'warn',
    description: 'a full-width comma ， or period ． directly after a Japanese character -- the guide marks これは，見本となる例です． as not to be used',
    authority: 'JTF Japanese Standard Style Guide (translation use) 4.0, 2026-07-25, 1.2.1 (the x example これは，見本となる例です．); the guide itself notes other style guides allow ，． -- hence warn',
  },
  'ja-space-between-fullwidth': {
    id: 'ja-space-between-fullwidth',
    script: 'ja',
    severity: 'warn',
    description: 'a space (ASCII or U+3000) between two full-width Japanese characters, unless both are Katakana (compound words, JTF 2.1.7)',
    authority: 'JTF Japanese Standard Style Guide (translation use) 4.0, 2026-07-25, 2.3.1.2 全角文字どうし: 原則として、全角文字どうしの間にスペースを入れません。(a Katakana compound is governed by 2.1.7 instead)',
  },

  'en-double-space-after-period': {
    id: 'en-double-space-after-period',
    script: 'en',
    severity: 'warn',
    description: 'two or more spaces after a sentence-ending period -- one space, not two',
    authority: 'Microsoft Writing Style Guide, Periods (learn.microsoft.com/en-us/style-guide/punctuation/periods): "Put one space, not two, after a period." -- a vendor guideline, not a multi-party standard',
  },
};

// Group 1 is the defect span itself (the ASCII punct, or the space run) --
// the lookaround on both sides is zero-width so it never appears in the
// match, and matchAll resets lastIndex per call so adjacent hits (a run of
// several half-width commas) are each found independently.
const ZH_HALFWIDTH_PUNCT_RE = /(?<=[一-鿿㐀-䶿])([,;:?!])(?=[一-鿿㐀-䶿])/g;
const ZH_SPACE_BEFORE_PUNCT_RE = /(?<=[一-鿿㐀-䶿])( +)(?=[，。、；：？！])/g;
// R14 EN: the period must follow a letter, a digit or a closer (so an ellipsis never matches), the run must be followed by
// text (a trailing double space is a Markdown hard line break), and a list marker ("1.  item") is not a sentence end.
// A table row is skipped in checkText below (cell padding is alignment, not prose).
// R14 JA. A Japanese character = Hiragana, Katakana or Han. The ASCII mark must follow one and be followed by another
// Japanese character, whitespace or the end of the line; a following Latin letter or digit (a file extension, a
// version, a Latin proper noun) is JTF 1.2.2's own exception and never matches.
const JA_HALFWIDTH_PUNCT_RE = /(?<=[぀-ヿ一-鿿㐀-䶿])([,.])(?=$|\s|[぀-ヿ一-鿿㐀-䶿])/g;
const JA_FULLWIDTH_COMMA_PERIOD_RE = /(?<=[぀-ヿ一-鿿㐀-䶿])([，．])/g;
// The space run sits between two Japanese characters that are NOT both Katakana: (Hiragana|Han) then any Japanese, or
// Katakana then (Hiragana|Han).
const JA_SPACE_BETWEEN_RE = /(?<=[ぁ-ゟ一-鿿㐀-䶿])([ 　]+)(?=[ぁ-ヿ一-鿿㐀-䶿])|(?<=[ァ-ヿ])([ 　]+)(?=[ぁ-ゟ一-鿿㐀-䶿])/g;
// R14 KO. A full-width mark touching a Hangul syllable or jamo on either side.
const KO_FULLWIDTH_PUNCT_RE = /(?<=[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F])[\uFF0C\uFF0E\uFF1F\uFF01\uFF1A]|[\uFF0C\uFF0E\uFF1F\uFF01\uFF1A](?=[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F])/g;
const EN_DOUBLE_SPACE_RE = /(?<=[A-Za-z0-9)\]"'”’]\.)(?<!^\s*\d+\.)( {2,})(?=\S)/g;

// Each CHECKS entry: [id, RegExp]. A rule fires on a line only when
// classifyLine(line) matches ITS OWN `script` field (CWK-101-DESIGN §2's
// "a rule table fires only on runs of ITS script").
const CHECKS = [
  ['zh-halfwidth-punct', ZH_HALFWIDTH_PUNCT_RE],
  ['zh-space-before-punct', ZH_SPACE_BEFORE_PUNCT_RE],
  ['ja-halfwidth-punct', JA_HALFWIDTH_PUNCT_RE],
  ['ja-fullwidth-comma-period', JA_FULLWIDTH_COMMA_PERIOD_RE],
  ['ja-space-between-fullwidth', JA_SPACE_BETWEEN_RE],
  ['ko-fullwidth-punct', KO_FULLWIDTH_PUNCT_RE],
  ['en-double-space-after-period', EN_DOUBLE_SPACE_RE],
];

// ---------------------------------------------------------------------------
// Markdown awareness -- STATE THE EXCLUSION, never "exactly like" another
// file (MED-1, r34 INSPECT: that phrasing shipped false -- the first cut
// dropped the indented-code exclusion and left the HTML/front-matter gaps
// below). What this engine excludes, exhaustively:
//   - a fenced code block (``` or ~~~), skipped whole
//   - inline code (`...`) and a link destination (](...)), masked same-
//     length so adjacency is preserved and no hit is manufactured
//   - a bare http(s):// URL, masked the same way
//   - an HTML comment or tag (<...>), masked up to its first `>` -- covers
//     an attribute or a comment body containing a space
//   - a blockquote line (`>`-prefixed), skipped whole
//   - a 4-space-indented code block, skipped whole (parity with
//     emdash.mjs:207-214's own rule and its stated trade: an indented
//     list-continuation line is over-excluded too, a miss never a hit)
//   - a YAML front matter block, ONLY when it opens the document
// ---------------------------------------------------------------------------
const mask = (s) => 'x'.repeat(s.length);

function maskInline(line) {
  // 16e (the zone file CoalWorks/emdash.mjs, CWK2-021): a span opens and closes on a backtick run of EXACTLY the same length, so the lookarounds keep a run
  // from being matched as a SUBSTRING of a longer one (a lone backtick then the first backtick of a longer run had masked the prose between them).
  let out = line.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, mask);
  // A destination may hold ONE level of balanced parentheses (Foo_(bar)); one the balanced rule cannot consume (a nest two deep, an unbalanced "(")
  // is masked up to its FIRST ")" by the old rule, the second alternative, so the prose after it stays visible.
  out = out.replace(/\]\((?:(?:[^()]|\([^()]*\))*\)|[^)]*\))/g, mask);
  // MED-1 (r34 INSPECT): the prior `<[^ >]*>` stopped at the FIRST space, so
  // any HTML comment or tag carrying a space or an attribute (`<!-- 注释, -->`,
  // `<span title="中,文">`) left its content unmasked. Masking up to the
  // first `>` instead fixed that -- but r34 RE-INSPECT (INFO, ruled by the
  // coder) found the widened form also swallowed ORDINARY PROSE bracketed
  // by a bare `<`...`>` with no tag shape at all (`如果甲<乙,那么丙>丁`), a
  // MISS. Requiring a real tag/comment/closing-tag opener right after `<`
  // (a letter, `/`, `!`, or `?` -- what every real HTML construct starts
  // with, and a Han/CJK character never is) closes that miss without
  // reopening MED-1: a `>` inside a quoted attribute value would still end
  // the mask early, an accepted, unlikely edge (emdash.mjs's own tag mask
  // carries the same shape).
  // A tag match always ends at a '>', so only the text up to the last '>' can hold one; the rest is kept as it is.
  const lastGt = out.lastIndexOf('>');
  if (lastGt !== -1) out = out.slice(0, lastGt + 1).replace(/<[a-zA-Z!/?][^>]*>/g, mask) + out.slice(lastGt + 1);
  out = out.replace(/https?:\/\/\S+/g, mask);
  return out;
}

// A fence opens with >=3 backticks or tildes after 0-3 SPACES (16e: a tab is four columns of indentation, so a tab-indented line is indented code,
// never a fence) and closes with a fence of the SAME character, AT LEAST the same length and followed only by spaces or tabs (CommonMark): `rest` is
// what follows the run, so the caller can refuse a would-be closer that carries an info string or words. OPEN, carried from the zone file and named
// not fixed: a backtick opener whose info string holds a backtick is inline code in CommonMark and is still read here as a fence.
function fenceInfo(line) {
  const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  return m ? { ch: m[1][0], len: m[1].length, rest: line.slice(m[0].length) } : null;
}

// LICENSE/NOTICE/COPYING-class files, and a <!-- third-party-text --> own-
// line marker for verbatim third-party wording elsewhere -- the identical
// two exclusions emdash.mjs ships, kept as an independent local copy rather
// than a cross-import (doc-quality's two engines are each self-contained).
const LEGAL_BASENAME_RE = /^(LICENSE|NOTICE|COPYING)(\..+)?$/i;
export function isLegalPath(file) {
  return LEGAL_BASENAME_RE.test(path.basename(file));
}
export const THIRD_PARTY_MARKER = '<!-- third-party-text -->';
const THIRD_PARTY_MARKER_RE = new RegExp(
  '^[ \\t]*' + THIRD_PARTY_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[ \\t]*$',
  'm'
);

/**
 * Scan one document's text for language-mechanics findings. Returns
 * [{ rule, script, severity, authority, line, col, length, snippet }] --
 * 1-based line.
 * Pure: takes text, never touches the filesystem, so a test can drive it.
 *
 * opts.plain disables all markdown awareness (fence/inline-code/URL/
 * blockquote handling) -- for a non-markdown source. opts.script restricts
 * to rules whose own `script` field matches (CLI's `--script`).
 */
export function checkText(text, opts = {}) {
  if (THIRD_PARTY_MARKER_RE.test(String(text))) return [];
  const checks = opts.script ? CHECKS.filter(([id]) => RULES[id].script === opts.script) : CHECKS;
  const findings = [];
  let fence = null;
  const lines = String(text).split(/\r?\n/);
  // MED-A (r34 RE-INSPECT) + FIXBACK 3 (r34): a `---` on line 0 is front
  // matter ONLY if line 1 is NON-BLANK and a closing `---`/`...` line is
  // found BEFORE any blank line and BEFORE any fence opener -- decided by a
  // LOOK-AHEAD, once, BEFORE the per-line loop, never discovered mid-scan.
  // Without SOME look-ahead, an UNTERMINATED leading `---` (or a doc that
  // simply opens with a thematic break, which is what a lone `---` means in
  // CommonMark) sets inFrontMatter TRUE and never clears it, silently
  // skipping the WHOLE REST OF THE DOCUMENT -- a false clean bill, the
  // exact anti-cry-wolf inversion this suite exists to prevent.
  //
  // The FIRST look-ahead (MED-A) tested only for EXISTENCE of a later `---`
  // or `...`, with no requirement on what sits between -- so a thematic
  // break PAIR bracketing an ordinary paragraph, a FAR thematic break, or a
  // `---` sitting INSIDE A FENCE all read as a valid closer and swallowed a
  // real defect (r34 FIXBACK 3, closed by this commit -- see this file's own
  // test suite for the reproducing cases). Real
  // Jekyll/Hugo front matter is a CONTIGUOUS `key: value` block; a thematic
  // break is conventionally followed by a blank line. So the look-ahead now
  // STOPS -- treats line 0 as NOT front matter, no closer accepted -- the
  // moment it meets a blank line or a fence opener before finding a closer.
  //
  // NAMED, ACCEPTED TRADE (stated, not hidden): front matter that itself
  // contains a blank line before its own closer is scanned as PROSE, never
  // silently skipped -- a Han-comma-Han sitting in such metadata could fire
  // a finding. Rare, visible, and never a silent false clean -- the same
  // direction the indented-code exclusion above already trades in.
  let frontMatterEnd = -1;
  if (!opts.plain && lines[0] !== undefined && lines[0].trim() === '---' &&
      lines[1] !== undefined && lines[1].trim() !== '') {
    for (let j = 1; j < lines.length; j++) {
      const lj = lines[j];
      if (lj.trim() === '') break; // a blank line before any closer -- not contiguous front matter
      if (fenceInfo(lj)) break; // a fence opener before any closer -- not contiguous front matter
      if (lj.trim() === '---' || lj.trim() === '...') { frontMatterEnd = j; break; }
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!opts.plain) {
      if (frontMatterEnd !== -1 && i <= frontMatterEnd) continue; // whole front-matter block: metadata, never prose
      const f = fenceInfo(raw);
      if (fence) {
        if (f && f.ch === fence.ch && f.len >= fence.len && /^[ \t]*$/.test(f.rest)) fence = null;
        continue; // inside a fence: content, never prose mechanics
      }
      if (f) { fence = f; continue; }
      if (/^\s{0,3}>/.test(raw)) continue; // blockquote: quoted matter
      // INDENTED CODE BLOCK (MED-1, r34 INSPECT): 4+ columns of leading indentation, a tab counting as four, is Markdown's other code form -- 4+ spaces,
      // or 0-3 spaces then a tab (16e), then any further spaces or tabs, then text. Parity with emdash.mjs's own identical rule and its stated trade:
      // indented CONTINUATION text inside a list item is skipped too, so this OVER-excludes; a miss is the safe direction, never a manufactured hit.
      if (/^(?: {4,}| {0,3}\t)[ \t]*\S/.test(raw)) continue;
    }
    const line = opts.plain ? raw : maskInline(raw);
    const script = classifyLine(line);
    if (!script) continue;
    for (const [id, re] of checks) {
      if (RULES[id].script !== script) continue;
      // R14 EN: a Markdown table row pads its cells with runs of spaces, which is alignment, never a sentence gap.
      if (id === 'en-double-space-after-period' && !opts.plain && /^\s*\|/.test(raw)) continue;
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) {
        findings.push({
          rule: id,
          script,
          severity: RULES[id].severity,
          // MED-2 (r34 INSPECT): SKILL.md step 2c promises a finding traces
          // to its cited standard via `authority` -- carried through here so
          // every consumer (the CLI's --json shape included) gets it, never
          // just the RULES table a caller has to cross-reference by hand.
          authority: RULES[id].authority,
          line: i + 1,
          col: m.index + 1,
          length: m[1] ? m[1].length : m[0].length,
          // CWK-120 (CodeRabbit, this line): the snippet was sliced out of the
          // MASKED line, so a finding whose 12-char context window reached an
          // inline code span / link / tag / URL reported `xxxxxx` instead of the
          // author's own text — a finding a human cannot act on without opening
          // the file. The OFFSETS were never wrong: `mask` is length-preserving
          // (`'x'.repeat(s.length)`), so the same indices address the same
          // characters in `raw`. Only the snippet's SOURCE changes here; `col`
          // and `length` above still come from the match on the masked line,
          // which is what makes them correct.
          snippet: raw.slice(Math.max(0, m.index - 12), m.index + (m[1] ? m[1].length : m[0].length) + 12),
        });
      }
    }
  }
  return findings;
}

export function checkFile(file, opts = {}) {
  if (isLegalPath(file)) return [];
  // T-17: a doc this CLI is pointed at may sit in a cloned repository; it is read bounded, kind-gated and under a
  // literal root (repo-fs.mjs docReadRoot): a link at a folder between that root and the file, a file link that
  // leaves its own folder, or a file outside the root is refused; a file link that stays inside its own folder is
  // read. opts.root is the project folder (the CLI's --root); without it the filesystem root of the path is the root.
  const base = docReadRoot(file, opts.root);
  const text = readRepoFileBounded(file, base, MAX_DOC_BYTES);
  if (text === null) throw docReadError(file, base, MAX_DOC_BYTES);
  return checkText(text, opts);
}

// ---------------------------------------------------------------------------
// CLI: node lang-mechanics.mjs [--plain] [--json] [--script en|zh|ja|ko] [--root=<dir>] <file...>
// Exit contract (load-bearing, see header): exit 0 on a findings run, exit 1
// ONLY on an unreadable file -- mirrors md-checks.mjs's own CLI exactly.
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
  const opts = { plain: args.includes('--plain'), json: args.includes('--json') };
  const scriptIdx = args.findIndex((a) => a === '--script');
  if (scriptIdx !== -1) opts.script = args[scriptIdx + 1];
  const rootArg = args.find((a) => a.startsWith('--root='));
  if (rootArg) opts.root = rootArg.slice('--root='.length);
  const listed = args.includes('--list');
  const runList = listed ? readListOrReport() : null;
  if (listed) opts.root = runList?.root;
  const files = listed ? (runList?.docs ?? []) : args.filter((a, i) => !a.startsWith('--') && (scriptIdx === -1 || i !== scriptIdx + 1));
  if (listed && rootArg) {
    console.error('usage: --list and --root=<dir> are two ways to give the root; use one');
    process.exitCode = 2;
  } else if (listed && runList === null) {
    // the refusal is printed and the exit code is 2
  } else if (!files.length) {
    console.error(`usage: ${selfCommand(import.meta.url)} [--plain] [--json] [--script en|zh|ja|ko] [--list | --root=<dir>] <file.md> [more.md ...]`);
    process.exitCode = 1;
  } else {
    // Under --json, stdout is the array alone; the run list line is a diagnostic, so it goes to stderr.
    if (listed && runList) (opts.json ? console.error : console.log)(runListLine(runList));
    const out = [];
    let total = 0;
    for (const f of files) {
      let findings;
      try {
        findings = checkFile(f, opts);
      } catch (e) {
        console.error(`FAIL ${f}: ${e && e.message ? e.message : e}`);
        process.exitCode = 1;
        continue;
      }
      total += findings.length;
      if (opts.json) {
        out.push({ file: f, findings });
      } else {
        for (const x of findings) console.log(`${f}:${x.line}:${x.col} [${x.rule}] ${RULES[x.rule].description} | ${JSON.stringify(x.snippet)}`);
      }
    }
    if (opts.json) console.log(JSON.stringify(out, null, 2));
    else console.log(`${total} finding(s) across ${files.length} file(s)`);
  }
}
