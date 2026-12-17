#!/usr/bin/env node
// CoalLedger test runner — the canonical gate suite. Enumerates EVERY test file
// explicitly and FAILS LOUD on drift in BOTH directions (listed-but-missing,
// on-disk-but-unlisted). Mirrors the CoalTipple/CoalWash runner (node --test
// with a directory arg proved unreliable on Node 24; a missing listed file must
// fail loud, never silently zero-match).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TESTS = [
  'scripts/lib/jsonc.test.mjs',
  'scripts/lib/jsonc-linear.test.mjs',
  'scripts/lib/wave-run.test.mjs',
  'scripts/lib/test-plan.test.mjs',
  'scripts/lib/config-schema.test.mjs',
  'scripts/lib/config-load.test.mjs',
  'scripts/lib/project-root-room.test.mjs',
  'scripts/lib/project-root-owner.test.js',
  'scripts/lib/md-ast.test.mjs',
  'scripts/lib/md-checks.test.mjs',
  'scripts/lib/md-nesting.test.mjs',
  'scripts/lib/doc-read-root.test.mjs',
  'scripts/test-sandbox.test.mjs',
  'scripts/lib/conductor.test.mjs',
  'scripts/lib/hooks.test.mjs',
  'scripts/lib/desc-cap.test.mjs',
  'scripts/lib/claude-ai-trim.test.mjs',
  'scripts/lib/build-claude-ai-zips.test.mjs',
  'scripts/build-claude-ai-zips.test.mjs',
  'scripts/lib/config-keys.test.mjs',
  'scripts/lib/pointer-check.test.mjs',
  'scripts/lib/git-env.test.mjs',
  'scripts/lib/git-env-census.test.mjs',
  'scripts/lib/git-env-pins.test.mjs',
  'scripts/lib/repo-fs.test.mjs',
  'scripts/lib/emdash.test.mjs',
  'scripts/lib/lang-mechanics.test.mjs',
  'scripts/lib/translation-pairs.test.mjs',
  'scripts/lib/doc-leak-gate.test.mjs',
  'scripts/lib/skill-shell-lines.test.mjs',
  'scripts/lib/run-list.test.mjs',
  'scripts/lib/run-list-engines.test.mjs',
  'scripts/lib/run-list-folder.test.mjs',
  'scripts/lib/session-end.test.mjs',
  'scripts/lib/repo-standard.test.mjs',
  'scripts/lib/main-module-guard.test.mjs',
  'scripts/lib/release-shape.test.mjs',
  'scripts/lib/asset-upload-mode.test.mjs',
  'scripts/lib/release-prune.test.mjs',
  'scripts/configure.test.mjs',
  'scripts/lib/configure-migrate.test.mjs',
  'scripts/lib/configure-reader.test.mjs',
  'scripts/lib/configure-readonly.test.mjs',
  'scripts/lib/repo-fs-toctou.test.mjs',
  'scripts/lib/repo-fs-expected.test.mjs',
  'scripts/build-plugin.test.mjs',
  'scripts/agy-validate.test.mjs',
  'scripts/verify.test.mjs',
  'scripts/verify-cold-start.test.mjs',
  'scripts/git-timeout.test.mjs',
  'scripts/hooks-exec-form.test.mjs',
  'scripts/cli-guard.test.mjs',
  'scripts/secret-scan.test.mjs',
  'scripts/secret-gate.test.mjs',
  'scripts/release-notes.test.mjs',
  'scripts/release-notes-link.test.mjs',
  'scripts/verify-release-shape.test.mjs',
  'scripts/decide-upload.test.mjs',
  'scripts/prune-release-zips.test.mjs',
  'scripts/front-door-links.test.mjs',
  'scripts/ag-hooks.test.mjs',
  'scripts/security-pins.test.mjs',
];

// Top-level `return` is a SyntaxError in a real ESM module (unlike CJS, which
// wraps a file in a function) -- so each guard below nests the rest of the
// script in its `else` rather than early-returning. process.exit() would
// truncate pending stdout writes (node/runtime.md §7, CWK-071); exitCode +
// natural fall-through preserves the exact same three outcomes.
const missing = TESTS.filter((t) => !fs.existsSync(path.join(repo, t)));
if (missing.length) {
  console.error(`test runner: ${missing.length} listed test file(s) MISSING — ${missing.join(', ')}`);
  process.exitCode = 1;
} else {
  const onDisk = [];
  for (const dir of ['scripts', 'scripts/lib', 'hooks']) {
    for (const f of fs.readdirSync(path.join(repo, dir))) {
      if (f.endsWith('.test.mjs') || f.endsWith('.test.js')) onDisk.push(`${dir}/${f}`);
    }
  }
  const orphans = onDisk.filter((f) => !TESTS.includes(f));
  if (orphans.length) {
    console.error(`test runner: ${orphans.length} on-disk test(s) NOT in the suite — ${orphans.join(', ')}. Add to scripts/test.mjs.`);
    process.exitCode = 1;
  } else {
    // 09a: the run is the canon wave runner (scripts/lib/wave-run.mjs, adopted by blob id from the .github canon): one `node --test --test-reporter=tap` child per file, the
    // next admitted only while a fresh machine reading says BREATHE (machine-reading.mjs, CoalFace's file), under the room's heap cap (scripts/lib/test-plan.mjs; the cap rides
    // NODE_OPTIONS so a test's own spawns inherit it), a finite clock per test and per file, a whole-run deadline that kills the tree, and stdout-sync.mjs as a preload so a
    // force-exited file keeps its tail. A file is judged by its TAP, never by its exit code alone: a file that exits 0 before its tests register is VACUOUS and the run is RED
    // (testing.md; measured on Node 24.19: process.exit(0) there prints "# pass 1" and exits 0). The room adds one check the canon names as open: expectationFindings, a lower bound
    // on the tests a PASS file must report. Dynamic and inside the step that needs it, per node/runtime.md section 1 (a gate entry imports node builtins only at the top).
    const { runWaves, skippedLines } = await import(pathToFileURL(path.join(repo, 'scripts', 'lib', 'wave-run.mjs')).href);
    const plan = await import(pathToFileURL(path.join(repo, 'scripts', 'lib', 'test-plan.mjs')).href);
    let run = null;
    // 29is: a file's own wall time is printed when it is slow (SLOW_FILE_LOG_MS), so the per-file clock is sized from a number a run printed. A file cut by its clock also exits, so a cut prints its time too.
    const started = new Map();
    const onEvent = (ev) => {
      if (ev.type === 'start') started.set(ev.file, Date.now());
      else if (ev.type === 'exit' && started.has(ev.file)) {
        const ms = Date.now() - started.get(ev.file);
        started.delete(ev.file);
        if (ms >= plan.SLOW_FILE_LOG_MS) console.log(`TIME ${ev.file} ${(ms / 1000).toFixed(1)} s`);
      }
    };
    try {
      run = await runWaves({ files: TESTS, cwd: repo, env: process.env, heapMb: plan.HEAP_MB, fileTimeoutMs: plan.TEST_TIMEOUT_MS, fileClockMs: plan.FILE_CLOCK_MS, deadlineMs: plan.RUN_TIMEOUT_MS, onEvent });
    } catch (e) {
      console.error(`FAIL test runner: the run did not start (${e && e.message ? e.message : 'error'})`);
      process.exitCode = 1;
    }
    if (run) {
      for (const r of run.results) {
        if (r.status === 'PASS' || r.status === 'SKIP') continue;
        console.log(`${r.status} ${r.name}: ${r.reason}`);
        if (r.stdout || r.stderr) console.error(`--- ${r.name} (${r.status}) ---
${r.stdout ?? ''}${r.stderr ?? ''}`);
      }
      const short = plan.expectationFindings(run.results, (f) => { try { return fs.readFileSync(path.join(repo, f), 'utf8'); } catch { return null; } });
      for (const s of short) console.log(`SHORT ${s}`);
      // A skipped test is named, never only counted (the canon's SKIPPED lines), and they print before the summary the way the canon's main() prints them.
      for (const line of skippedLines(run.results)) console.log(line);
      console.log(run.summary.line);
      if (short.length) console.log(`test runner: RED -- ${short.length} file(s) failed the declared-test lower bound (SHORT lines above)`);
      process.exitCode = run.exitCode !== 0 || short.length ? 1 : 0;
    }
  }
}
