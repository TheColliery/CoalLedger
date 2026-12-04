// 35a C4 (the path race, CoalMine's class C1): a doc-pinning test, RED today by design.
// It reads SECURITY.md (path in SECURITY_MD, default ./SECURITY.md under the cwd) and asks whether the
// "Known limits, not closed." bullet names, as a limit, each kind of shipped act whose check and act
// are separate lookups: the config write (named today, item (c)), the doc read (named today, item (d)),
// and the removes and session-state writes the hooks and the sweep make in the temp folder (NOT named today).
// The kept pin for SECURITY.md's Known-limits items (T-133): the check-then-act windows of the temp-folder writes and removes.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const file = process.env.SECURITY_MD || path.resolve('SECURITY.md');
let text = fs.readFileSync(file, 'utf8');
if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
const bullet = text.split(/\r?\n/).find((l) => /^- \*\*Known limits, not closed\.\*\*/.test(l)) || '';
// one item per "(a)", "(b)" ... label
const items = bullet.split(/\s\((?=[a-z]\)\s)/).slice(1).map((s) => s.slice(2).trim());
const RACE = /separate steps|window|race|swap|between the check|in between/i;
const has = (...res) => items.some((it) => res.every((re) => re.test(it)) && RACE.test(it));

test('control: the Known limits bullet exists and is split into labelled items', () => {
  assert.ok(bullet, `no "Known limits, not closed." bullet in ${file}`);
  assert.ok(items.length >= 2, `expected labelled items, got ${items.length}`);
});

test('the config write names its check-then-write window (item (c) today)', () => {
  assert.ok(has(/write/i, /config/i), 'no Known-limits item names the config write window');
});

test('the doc read names its check-then-open window (item (d) today)', () => {
  assert.ok(has(/read/i, /doc/i), 'no Known-limits item names the doc read window');
});

test('the temp-folder removes (SessionEnd, the Stop hook, the staleness sweep, --list-path) name their check-then-remove window', () => {
  assert.ok(has(/remov|delet|unlink|sweep/i, /temp/i),
    'RED: no Known-limits item names that the hooks\' and the sweep\'s removes check a name and then remove it by name in a separate step, ' +
    'closed only by the folder\'s own permissions (a sticky or per-user temp folder, the 0700 private folder)');
});

test('the session-state append (.docs) names its lstat-then-append window', () => {
  assert.ok(has(/\.docs|session[- ]state|append/i),
    'RED: the doc tracker\'s lstat-then-append residual is named in its code comment only (coalledger-doctrack.js), not in SECURITY.md');
});
