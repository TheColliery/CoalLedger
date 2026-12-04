// 36a (T-134): the doc-leak canary's gate. The agent route read `docLeak` as a plain global + project merge, so a cloned
// repository's project `true` re-enabled a canary the user had turned off globally, while the conductor's offer read the
// clamped value (hooks-safety.md section 9). This engine prints the `docLeak` and `publicMode` values in effect AFTER the
// clamp, from the same loadMergedConfig the conductor uses, so the agent route and the conductor route read one value.
//
// The project root comes from the run list, never from the command line: the agent writes it with its file tool to the path
// --list-path prints, exactly as translation-pairs.mjs does. --json prints one object {"docLeak": <bool>, "publicMode": <bool>}
// and nothing else on stdout. Every error goes to stderr with a non-zero exit. Zero-dep: node built-ins and the config
// cascade that rides beside this file in the skill copy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRunList, runListLine, listPathCli } from './repo-fs.mjs';
import { loadMergedConfig } from './config-load.mjs';
import { clampedRead } from './config-schema.mjs';

const USAGE = 'usage: node doc-leak-gate.mjs (--list-path | --list [--json] | --help)';
const KNOWN = new Set(['--list', '--json', '--help']);

// Both values pass through the schema's own validity rule (clampedRead). The consent clamp for docLeak already ran inside
// loadMergedConfig, so a project file can turn the canary off but never back on over a global false.
export function gateValues(root) {
  const cfg = loadMergedConfig({ cwd: root });
  return { docLeak: clampedRead(cfg, 'docLeak') === true, publicMode: clampedRead(cfg, 'publicMode') === true };
}

function isMainModule(url) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync.native(fileURLToPath(url)) === fs.realpathSync.native(process.argv[1]);
  } catch {
    return false;
  }
}

function run(asJson) {
  let runList;
  try { runList = readRunList(); } catch (e) { console.error(e.message); process.exitCode = 2; return; }
  let isFolder = false;
  try { isFolder = fs.statSync(runList.root).isDirectory(); } catch { isFolder = false; }
  if (!isFolder) { console.error(`the run list's root ${runList.root} is not a folder`); process.exitCode = 2; return; }
  let values;
  try { values = gateValues(runList.root); } catch (e) {
    console.error(`the config could not be read: ${e && e.message ? e.message : 'error'}`);
    process.exitCode = 1;
    return;
  }
  if (asJson) { console.log(JSON.stringify(values, null, 2)); return; }
  console.log(runListLine(runList));
  console.log(`docLeak: ${values.docLeak}`);
  console.log(`publicMode: ${values.publicMode}`);
}

if (isMainModule(import.meta.url) && !listPathCli()) {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => !KNOWN.has(a));
  if (unknown.length) {
    console.error(`unknown argument ${JSON.stringify(unknown[0])}`);
    console.error(USAGE);
    process.exitCode = 2;
  } else if (args.includes('--help')) {
    console.log(USAGE);
  } else if (!args.includes('--list')) {
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    run(args.includes('--json'));
  }
}
