// The Antigravity hook file names its script, and its entries start clean in a
// modelled Antigravity start (35a, CW-128). A bare interpreter (`"command": "node"`
// with no script) is what the updater's `agy plugin import` left behind in the
// parked dead file: Antigravity then runs `node` with the payload as a program,
// and every hook of the plugin fails. Five legs:
//   a. a pure checker over a hook manifest of either shape (Claude and Antigravity);
//   b. every script an Antigravity entry names exists under that file's own root;
//   c. a hermetic spawn of each entry of plugin/hooks.json as this test models
//      Antigravity's start: quote-aware split, no shell, cwd = plugin/, a fixture
//      payload on stdin, the hooks-safety section 7 sandbox, every CLAUDE_* cleared;
//   d. the platform-configs template, with its // lines stripped, names a script in
//      every entry and keeps its __COALLEDGER_DIR__ placeholder.
// The start shape (cwd = the plugin root, no shell, a quote-aware split) is this
// test's model of Antigravity's; the live check is owed (T-135).
// Zero-dep (node:test only). Hook files are read, never written. The parked dead
// file is a committed byte copy at scripts/fixtures/ag-hooks/agy-import.hooks.json.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const PLUGIN = path.join(REPO, 'plugin');
const ROOT_HOOKS = path.join(REPO, 'hooks.json');
const PLUGIN_HOOKS = path.join(PLUGIN, 'hooks.json');
const CLAUDE_HOOKS = path.join(REPO, 'hooks', 'hooks.json');
const TEMPLATE = path.join(REPO, 'platform-configs', 'hooks.json');
// The dead file the updater's agy import produced (2026-12-01), committed as a byte copy.
const FIXTURE = path.join(here, 'fixtures', 'ag-hooks', 'agy-import.hooks.json');

const INTERPRETERS = new Set(['node', 'node.exe', 'bun', 'bun.exe', 'deno', 'deno.exe', 'python', 'python.exe', 'python3', 'python3.exe']);
const SCRIPT_RE = /\.(?:m?js|cjs)$/i;
const AG_HOOK_ENV_TIMEOUT_MS = 20000;

// Quote-aware split, the way a POSIX shell splits a simple command (no expansion, no pipes).
function splitCommand(cmd) {
  const out = [];
  let cur = '';
  let quote = null;
  let started = false;
  for (const ch of cmd) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) { out.push(cur); cur = ''; started = false; }
    } else {
      cur += ch;
      started = true;
    }
  }
  if (quote) throw new Error(`unterminated quote in ${JSON.stringify(cmd)}`);
  if (started) out.push(cur);
  return out;
}

function isBareInterpreter(argv) {
  return argv.length > 0 && INTERPRETERS.has(path.basename(argv[0]).toLowerCase());
}

// True when some argument after the interpreter names a script file.
function namesScript(argv) {
  return argv.slice(1).some((t) => !t.startsWith('-') && SCRIPT_RE.test(t));
}

// Every hook entry of either shape, flattened to { where, command, args, claude }.
function hookEntries(doc) {
  const out = [];
  if (doc && typeof doc.hooks === 'object' && doc.hooks !== null && !Array.isArray(doc.hooks)) {
    for (const [event, groups] of Object.entries(doc.hooks)) {
      for (const g of groups || []) {
        for (const h of (g && g.hooks) || []) out.push({ where: event, command: h.command, args: h.args, claude: true });
      }
    }
    return out;
  }
  for (const [plugin, events] of Object.entries(doc || {})) {
    for (const [event, list] of Object.entries(events || {})) {
      for (const e of list || []) {
        const hs = Array.isArray(e.hooks) ? e.hooks : [e];
        for (const h of hs) out.push({ where: `${plugin}.${event}`, command: h.command, args: h.args, claude: false });
      }
    }
  }
  return out;
}

// Leg a: findings for a hook manifest of either shape. An empty array is green.
function checkHookManifest(text) {
  const findings = [];
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return [`not JSON: ${e.message}`]; }
  for (const h of hookEntries(doc)) {
    if (typeof h.command !== 'string' || h.command.trim() === '') { findings.push(`${h.where}: no command`); continue; }
    let argv;
    try { argv = splitCommand(h.command); } catch (e) { findings.push(`${h.where}: ${e.message}`); continue; }
    if (!isBareInterpreter(argv)) continue;
    const argsNameScript = Array.isArray(h.args) && h.args.some((a) => typeof a === 'string' && SCRIPT_RE.test(a));
    if (h.claude ? !(argsNameScript || namesScript(argv)) : !namesScript(argv)) {
      findings.push(`${h.where}: command ${JSON.stringify(h.command)} is a bare interpreter and names no script`);
    }
  }
  return findings;
}

// Leg b: Antigravity entries whose named script is missing under the file's root.
function missingScripts(text, root) {
  const missing = [];
  const doc = JSON.parse(text);
  for (const h of hookEntries(doc)) {
    if (h.claude || typeof h.command !== 'string') continue;
    const argv = splitCommand(h.command);
    const script = argv.slice(1).find((t) => !t.startsWith('-') && SCRIPT_RE.test(t));
    if (script && !fs.existsSync(path.resolve(root, script))) missing.push(`${h.where}: ${script} not under ${root}`);
  }
  return missing;
}

function tmpDir() { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clg-35a-'))); }
function clean(dir) { fs.rmSync(dir, { recursive: true, force: true }); }

// Leg c environment: the hooks-safety section 7 sandbox. Every CLAUDE_* key cleared, NODE_OPTIONS replaced by the heap cap.
function agEnv(home, tmp) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^CLAUDE_/i.test(k) || k.toUpperCase() === 'NODE_OPTIONS') continue;
    env[k] = v;
  }
  return { ...env, HOME: home, USERPROFILE: home, TEMP: tmp, TMP: tmp, TMPDIR: tmp, NODE_OPTIONS: '--max-old-space-size=256' };
}

// The AG payload, camelCase protojson: conversationId, workspacePaths[], transcriptPath (conductor.test.mjs, AG section).
function agPayload(proj) {
  return JSON.stringify({ conversationId: 'c35a-hermetic', workspacePaths: [proj], transcriptPath: path.join(proj, 'transcript.jsonl') });
}

// The once-per-session marker folder (the conductor's own naming, as conductor.test.mjs reads it).
function markerFolderName() { return typeof process.getuid === 'function' ? `coalledger-${process.getuid()}` : 'coalledger'; }

// The template with its // comment lines removed (the template says its object below them is strict JSON).
function stripLineComments(raw) {
  return raw.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
}

// ---------------------------------------------------------------------------
// Leg a: the checker, red witnesses first, then green on the room's files.
// ---------------------------------------------------------------------------

test('leg a red: the parked dead file (committed byte copy) fails the checker on every entry', () => {
  const findings = checkHookManifest(fs.readFileSync(FIXTURE, 'utf8'));
  assert.strictEqual(findings.length, 3, `PostToolUse, SessionStart and Stop are each a bare node; got: ${JSON.stringify(findings)}`);
});

test('leg a red: a Claude-shape entry with command node and no args fails', () => {
  const text = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node' }] }] } });
  const findings = checkHookManifest(text);
  assert.strictEqual(findings.length, 1, `got: ${JSON.stringify(findings)}`);
});

test('leg a red: an Antigravity-shape entry with command node and no script fails', () => {
  const text = JSON.stringify({ coalledger: { Stop: [{ type: 'command', command: 'node', timeout: 60 }] } });
  assert.strictEqual(checkHookManifest(text).length, 1);
});

test('leg a green: a Claude-shape entry whose args name the script passes', () => {
  const text = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/x.js'] }] }] } });
  assert.deepStrictEqual(checkHookManifest(text), []);
});

test('leg a green: the room hooks.json, plugin/hooks.json and hooks/hooks.json pass the checker', () => {
  for (const f of [ROOT_HOOKS, PLUGIN_HOOKS, CLAUDE_HOOKS]) {
    assert.deepStrictEqual(checkHookManifest(fs.readFileSync(f, 'utf8')), [], `checker findings for ${path.relative(REPO, f)}`);
  }
});

// ---------------------------------------------------------------------------
// Leg b: every script an Antigravity entry names exists under its file's own root.
// ---------------------------------------------------------------------------

test('leg b: each Antigravity entry names a script that exists under its file root', () => {
  assert.deepStrictEqual(missingScripts(fs.readFileSync(ROOT_HOOKS, 'utf8'), REPO), []);
  assert.deepStrictEqual(missingScripts(fs.readFileSync(PLUGIN_HOOKS, 'utf8'), PLUGIN), []);
});

// ---------------------------------------------------------------------------
// Leg c: a hermetic spawn of each plugin/hooks.json entry, in this test's model of Antigravity's start.
// ---------------------------------------------------------------------------

test('leg c: each plugin/hooks.json entry starts clean in a modelled Antigravity start', (t) => {
  const doc = JSON.parse(fs.readFileSync(PLUGIN_HOOKS, 'utf8'));
  const entries = hookEntries(doc);
  assert.ok(entries.length > 0, 'plugin/hooks.json names at least one entry');
  for (const h of entries) {
    t.test(`${h.where}: ${h.command}`, () => {
      const argv = splitCommand(h.command);
      const tmp = tmpDir();
      try {
        const home = path.join(tmp, 'home');
        const proj = path.join(tmp, 'proj');
        fs.mkdirSync(home);
        fs.mkdirSync(proj);
        const r = spawnSync(argv[0], argv.slice(1), {
          cwd: PLUGIN,
          input: agPayload(proj),
          encoding: 'utf8',
          timeout: AG_HOOK_ENV_TIMEOUT_MS,
          maxBuffer: 1 << 20,
          shell: false,
          windowsHide: true,
          env: agEnv(home, tmp),
        });
        assert.strictEqual(r.error, undefined, `spawn error: ${r.error}`);
        assert.strictEqual(r.signal, null, `not killed by a signal (${r.signal})`);
        assert.strictEqual(r.status, 0, `exit 0 (stderr: ${r.stderr})`);
        assert.strictEqual(r.stderr, '', 'stderr is empty');
        assert.ok(!/SyntaxError/.test(`${r.stdout}${r.stderr}`), 'no SyntaxError anywhere');
        // The sandbox has no config, so the first PreInvocation must emit: stdout is one injectSteps object, never empty.
        const out = r.stdout.trim();
        assert.notStrictEqual(out, '', 'stdout is non-empty: the first PreInvocation emits the injectSteps offer');
        const obj = JSON.parse(out);
        assert.deepStrictEqual(Object.keys(obj), ['injectSteps'], 'stdout is one JSON object whose only key is injectSteps');
        // Positive control: the hook ran, so the once-per-session marker exists under the sandboxed temp folder.
        const markers = fs.existsSync(path.join(tmp, markerFolderName()))
          ? fs.readdirSync(path.join(tmp, markerFolderName())).filter((n) => n.endsWith('.marker'))
          : [];
        assert.ok(markers.length >= 1, 'the entry ran: a session marker was written under the sandboxed TEMP');
      } finally { clean(tmp); }
    });
  }
});

// ---------------------------------------------------------------------------
// Leg d: the platform-configs template names a script in every entry and keeps its placeholder.
// ---------------------------------------------------------------------------

test('leg d: platform-configs/hooks.json (// lines stripped) names a script in every entry and keeps __COALLEDGER_DIR__', () => {
  const stripped = stripLineComments(fs.readFileSync(TEMPLATE, 'utf8'));
  const doc = JSON.parse(stripped);
  const entries = hookEntries(doc);
  assert.ok(entries.length > 0, 'the template names at least one entry');
  for (const h of entries) {
    assert.ok(namesScript(splitCommand(h.command)), `${h.where} names a script: ${h.command}`);
    assert.ok(h.command.includes('__COALLEDGER_DIR__'), `${h.where} keeps the __COALLEDGER_DIR__ placeholder`);
  }
  assert.deepStrictEqual(checkHookManifest(stripped), []);
});
