<div align="center">

# 📒 CoalLedger

> *A working mine keeps two things: the coal and the ledger. The ledger is the written record—and a mine with a wrong ledger is lying to everyone who reads it.* This one keeps your DOCS healthy: **CoalMine for documentation.**

**A docs-health canary suite**—6+1 canaries that catch the six ways a doc goes bad (wrong · incomplete · stale · contradictory · broken · unreadable, plus config-gated leaked), structure detection through a vendored CommonMark+GFM AST engine so things that render fine are never flagged, severity judged by context, and fixes always behind a choice-gated menu—never auto-applied.

![version](https://img.shields.io/github/v/tag/TheColliery/CoalLedger?label=version&color=blue)
![license](https://img.shields.io/badge/license-Apache_2.0-blue)
![status](https://img.shields.io/badge/status-beta-orange)
![CodeRabbit Pull Request Reviews](https://img.shields.io/coderabbit/prs/github/TheColliery/CoalLedger?utm_source=oss&utm_medium=github&utm_campaign=TheColliery%2FCoalLedger&labelColor=171717&color=FF570A&link=https%3A%2F%2Fcoderabbit.ai&label=CodeRabbit+Reviews)

![Claude Code: validated](https://img.shields.io/badge/Claude_Code-validated-brightgreen)
![Antigravity: validated (plugin folder + directory install, agy 1.4.12)](https://img.shields.io/badge/Antigravity-validated_(plugin_folder_%2B_directory_install%2C_agy_1.4.12)-brightgreen)
![Cursor: works with](https://img.shields.io/badge/Cursor-works_with-blue)
![Codex: works with](https://img.shields.io/badge/Codex-works_with-blue)
![Gemini CLI: works with](https://img.shields.io/badge/Gemini_CLI-works_with-blue)
![Cline: works with](https://img.shields.io/badge/Cline-works_with-blue)
![Copilot: works with](https://img.shields.io/badge/Copilot-works_with-blue)
![claude.ai: works with](https://img.shields.io/badge/claude.ai-works_with-blue)

[Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [Privacy](PRIVACY.md) · [Releases](https://github.com/TheColliery/CoalLedger/releases)

**Docs:** [docs.thecolliery.org/tools/coalledger](https://docs.thecolliery.org/tools/coalledger)

**Part of [TheColliery](https://github.com/TheColliery)**—siblings: **[CoalMine](https://github.com/TheColliery/CoalMine)** (quality canaries) · **[CoalTipple](https://github.com/TheColliery/CoalTipple)** (model/effort routing) · **[CoalBoard](https://github.com/TheColliery/CoalBoard)** (consensus board) · **[CoalHearth](https://github.com/TheColliery/CoalHearth)** (warm-resume) · **[CoalFace](https://github.com/TheColliery/CoalFace)** (fan-out discipline) · **[CoalWash](https://github.com/TheColliery/CoalWash)** (memory defrag) · **[CoalGob](https://github.com/TheColliery/CoalGob)** (OS-trash delete guard, PUBLIC BETA v0.1.0-beta.1).

</div>

---

## 📒 What it is

Code has linters, tests, and CI; docs mostly have hope. A README that drifted from the code, a translated doc that stopped matching its counterpart, a dead install link, a stale version badge—each is silent breakage a reader trusts. CoalLedger is the docs-side mirror of [CoalMine](https://github.com/TheColliery/CoalMine)'s code canaries: a cheap, always-available health scan for ANY document—a README, a spec, a report, a translation—not just developer docs. The source of truth a doc is checked against is whatever it renders: the code, the data, an original text, or reality.

## ⚙️ How it works

Seven canaries, one distinct failure mode each:

| # | Canary | Catches | Layer |
|---|---|---|---|
| 1 | `doc-grounding` | **WRONG**—claims ≠ their source of truth (code · data · original text · reality); verified real-time, multi-source; offline degrades to `⚠️ unverified` | semantic + mechanical recompute |
| 2 | `doc-standard` | **INCOMPLETE**—missing vs the doc kind's standard (required sections, undocumented public surface); the repository scope adds license, contributing guide, vulnerability-reporting route and release notes | semantic + mechanical (repository pass) |
| 3 | `doc-rot` | **STALE**—old versions/dates/badges, dead TODOs, superseded instructions | mechanical age-markers + semantic |
| 4 | `doc-consistency` | **CONTRADICTORY**—docs disagreeing, terminology drift, cross-language drift; the mechanical layer checks only the translation pairs you declare (`translationPairs`) | mechanical (declared pairs) + semantic |
| 5 | `doc-structure` | **BROKEN**—links/anchors/headings/tables/refs/image-alt, via the AST engine | mechanical |
| 6 | `doc-quality` | **UNREADABLE / MALFORMED**—bloat, unclear prose, language mechanics (typo · grammar · spelling · orthography) | semantic + mechanical |
| 7 | `doc-leak` (config-gated) | **LEAKED**—prose-level sensitive content in a public-facing doc; token-shaped secrets stay gitleaks' job | semantic, SUSPECTED-only |

Two tiers, one discipline:

- **Quick** = the mechanical layers—deterministic, ~free, report-only.
- **Full** = the semantic layers—model judgment, paid, always a separate consent.
- **Where a mechanical layer exists, detection is deterministic; severity never is** (one canary, `doc-leak`, is semantic-only; `doc-consistency`'s mechanical layer covers only its declared translation pairs). A broken link in an archive is LOW; the same link in an install step is CRITICAL—every finding is judged in context, and CONFIRMED findings are reported separately from SUSPECTED ones (anti-cry-wolf).
- **Fixes are choice-gated.** Every report ends in a menu (apply safe fixes / let me pick / report only); a live doc is never auto-edited.

> [!IMPORTANT]
> CoalLedger checks docs-**HEALTH**, not content correctness. It verifies only what it can fetch or recompute; a claim needing formal verification—a proof, high-precision math, an error-not-allowed decision—escalates to [CoalBoard](https://github.com/TheColliery/CoalBoard). And the AST engine's honest ceiling is **CommonMark+GFM fidelity, not "100% GitHub-pixel fidelity"**—known host-specific quirks are flagged as limits, not silently guessed.

Multilingual by construction: the mechanical layers are language-agnostic—never an English keyword—by structure, position, and meaning; `doc-structure` reads that structure off its AST, the engines a skill's Method names run their own checks (`doc-quality` em-dash and script mechanics, `doc-consistency` translation pairs, `doc-standard` repository scope), and the rest read off an agent's own read of the doc. The semantic layers work in the doc's own language, degrading to low-confidence flags—never false alarms—on a poorly-handled one. Cross-language drift between a doc and its translation is a first-class check.

### Docs memory-drift reminder

Separate from the canaries—it scans nothing and reports nothing. If documentation files (`.md` `.mdx` `.markdown` `.rst` `.txt` `.adoc` `.asciidoc` `.org`) were edited but `MEMORY.md` has not been updated this session, CoalLedger emits **one quiet reminder addressed to you** (`systemMessage`—a line in the session transcript and the interactive UI; the model does not read it) when the agent finishes responding: no findings, no fix menu, and it never blocks. Update `MEMORY.md` once and it stays quiet for the rest of the session. It fires only where the project uses the `MEMORY.md` convention (a `MEMORY.md` at the project root), and `docsDriftNudge: false` silences it. Capability-keyed like everything else here—it needs a Stop hook with a surfaced-message output, which today means Claude Code (Antigravity's engine documents no such channel).

This is the DOCS half of a pair: [CoalMine](https://github.com/TheColliery/CoalMine)'s `memoryDriftNudge` covers CODE edits, CoalLedger's covers DOC edits. The two watch disjoint file extensions, and a single `MEMORY.md` update satisfies both.

## 🧭 Compatibility

Cross-agent by design—the canaries are plain SKILL.md contracts and the engine is zero-dependency Node scripts any agent can run. The activation ladder is capability-keyed, never a platform table: **has lifecycle hooks** → wire the shipped session-start conductor (Claude Code—validated; Antigravity—validated on its plugin-folder and directory-install routes, agy 1.4.12, see Install) and the canaries offer themselves at the right moment; **no hooks** → best-effort agent-driven (an always-loaded instruction can offer the right canary—probabilistic, not hook parity); **always** → manual (invoke `doc-structure`, `doc-grounding`, … or ask for a docs scan).

Support tiers, honestly labeled—**`validated`** (a real end-to-end run has happened, for exactly the route and version named) or **`works with`** (built for it, not yet proven there): **Claude Code—validated** (live plugin, launched + dogfooded 2026-07-09) · **Antigravity—validated** for the plugin-folder and directory-install routes on agy 1.4.12 (headless `agy -p`, Windows, 2026-10-31; one run per route; the conductor's once-per-session marker was written, and the model answered yes to a probe question about CoalLedger in its context; the interactive IDE was not exercised; the GitHub-link install's one run sent no prompt, so the conductor was not exercised on that route, see Install) · **every other platform—works with** (every other skill-reading platform needs only the file-copy install below, since read/analyze canaries need a platform that reads SKILL.md—none has been run end-to-end there either, so no higher claim exists for them than for Antigravity's measured routes and Claude Code). Gemini CLI is business-tier only (Standard/Enterprise—individual tiers ended 2026-06-18).

## 🚀 Install

Claude Code · claude.ai (Release ZIPs) · Antigravity · other agents

**Claude Code**—one command pair (also wires the session-start conductor and the quiet docs memory-drift reminder):

```bash
claude plugin marketplace add TheColliery/CoalLedger
claude plugin install coalledger@coalledger
```

**claude.ai**—confirmed as an upload path on 2026-10-09: the owner uploaded `doc-rot.zip`, one of the seven ZIPs built the same way, in two accounts. It passed the upload's security scan and is listed under "Created by you" with its name and description; the upper-case `SKILL.md` passed. Two points are untested, not refused: a lower-case `skill.md`, and a description of 201 bytes (the limit our build trims to is 200). claude.ai takes a skill as a ZIP whose top level is the skill folder itself (`<skill-name>/SKILL.md` inside the archive; a `SKILL.md` at the root of the ZIP is not recognised as a skill), added under Customize > Skills. **The [Releases page](https://github.com/TheColliery/CoalLedger/releases) carries the ZIPs:** this repository has one Release, the launch-form pre-release, and it is re-pointed to a newer pre-release tag so that it carries that tag's ZIPs, one per canary (`doc-consistency.zip`, `doc-grounding.zip`, `doc-leak.zip`, `doc-quality.zip`, `doc-rot.zip`, `doc-standard.zip` and `doc-structure.zip`), and a `SHA256SUMS.txt`. Read the current tag from that Release's own title, never from this README. Each file sits at `https://github.com/TheColliery/CoalLedger/releases/download/<tag>/<file>`, where `<file>` is one of the names above and `<tag>` is the tag the title names. While the only Release is a pre-release, `/releases/latest` bounces to the list, so use the Releases page. A stable tag gets its own Release with ZIPs, and a later beta tag adds no second Release. To build the ZIPs yourself from a checkout: `node scripts/build-claude-ai-zips.mjs` stages one folder per canary in a git-ignored output folder, and you zip each staged folder from its parent (`zip -r doc-structure.zip doc-structure/`, then `unzip -l doc-structure.zip` should list every entry under `doc-structure/`). **Don't hand-zip `plugin/skills/` or its contents instead:** the build trims each ZIP's frontmatter `description` to 200 characters (our own choice for the skill listing; claude.ai's documented limit is 1,024 and our source descriptions stay under it), and the source `skills/*/SKILL.md` is never edited. The Release's `SHA256SUMS.txt` covers every ZIP, and detects corruption only, not tampering. To check the downloads, run `sha256sum -c SHA256SUMS.txt` in the folder that holds the downloaded ZIPs and the sums file.

**Antigravity**—three routes, each measured on agy 1.4.12 (headless `agy -p`, Windows). **Plugin folder (the route with the conductor):** copy the whole `plugin/` folder (committed in this repository, so no build step is needed) to `<workspace>/.agents/plugins/coalledger/` (measured: the shipped `plugin/` copied as is; the conductor fired). **Directory install:** `git clone https://github.com/TheColliery/CoalLedger`, then `agy plugin install <clone>` on that folder (measured on the same files; the conductor fired). The clone lands on the default branch, `main`. It installs the clone as it stands; for a later version, update the clone and install again. No updater is claimed for this route. **GitHub link:** `agy plugin install https://github.com/TheColliery/CoalLedger` (measured: exit 0, the plugin, its seven skills and its hook listed, `agy plugin validate` exited 0 with two warnings, on the `commands` and `hooks/hooks.json` entries; its one run sent no prompt, so the conductor was not exercised on that route). The link install clones the whole repository, so its `skills/doc-structure/` holds the contract without the AST engine (a known limit, T-10): use the plugin folder for `doc-structure`'s mechanical engine. **File copy:** copy the built skill folders from [`plugin/skills/`](plugin/skills) into `~/.gemini/config/skills/` (global) or `<workspace>/.agents/skills/` (project). Each folder is self-contained—`doc-structure` carries the AST engine beside itself in its own `lib/`, so nothing else has to travel with it. (Copy from `plugin/skills/`, not the repo's `skills/`: the latter holds the contracts only, without the engine.) Do not use `agy plugin import claude`: it breaks the hooks (measured).

**Auto conductor on AG (validated on the plugin-folder and directory-install routes, agy 1.4.12):** AG 2.0 ships a real hook engine, so the canary offers ride Antigravity's `PreInvocation` through [`hooks/ag-conductor.js`](hooks/ag-conductor.js) (it requires its sibling [`hooks/coalledger-conductor.js`](hooks/coalledger-conductor.js)—one offer text for both platforms). On the plugin routes above, the root `plugin.json` and `hooks.json` wire it with no edit. On the file-copy route the conductor is the one piece that needs more than a skill folder: copy `plugin/hooks/` **and** `plugin/scripts/lib/` side by side (the hooks resolve the shared config library at `../scripts/lib`; use the two copies under `plugin/`, not the repository root's `hooks/` and `scripts/lib/`, whose `scripts/lib/` also holds the test files; this route's wiring was not re-measured for this release, see the caveat below), then copy [`platform-configs/hooks.json`](platform-configs/hooks.json) into place and replace `__COALLEDGER_DIR__` with the directory holding them. **Known caveat:** the wire location for that file-copy route regressed on an AG update (2026-07-12 → 07-16)—the two previously-documented locations (global `~/.gemini/config/hooks.json`, project `<workspace>/.agents/hooks.json`) stopped executing, and the AG state dir moved—so re-derive the current hooks.json location from AG's own docs before wiring (the template carries the same note). Neither location was re-measured for this release. Wiring at a dead path is inert-harmless: the adapter simply never runs, and manual canary invocation is unaffected either way. Once the conductor is wired, the directive fires at most once per session; measured on agy 1.4.12 (one run per route): the once-per-session marker was written on both routes. The self-update nudge is deliberately not ported (its payload is Claude-Code plugin machinery); on AG, update by re-copying.

**Other agents**—the same file-copy from `plugin/skills/` into your platform's skill directory. No `install.mjs` step—the canaries are plain SKILL.md contracts over the zero-dep engine.

The conductor hook wires automatically on Claude Code (validated) and on Antigravity through the plugin-folder and directory-install routes above (validated for agy 1.4.12, headless, one run per route); every other surface runs the canaries **manually** (invoke `doc-structure`, `doc-grounding`, … or ask for a docs scan). No API keys, no network, no `npm install`.

## Commands

| Command | What it does |
|---|---|
| `/coalledger:doc-structure` | Runs one doc canary on the files you name. The other six take the same form—`/coalledger:doc-grounding`, `/coalledger:doc-standard`, `/coalledger:doc-rot`, `/coalledger:doc-consistency`, `/coalledger:doc-quality`, `/coalledger:doc-leak`—and what each one catches is the table in [How it works](#️-how-it-works). |
| `/coalledger:stats` | Reports the scans run and findings this session by canary and severity, plus which canaries are enabled here and at what severity floor. Read-only, session-local. |
| `/coalledger:update` | Checks for a newer CoalLedger version and offers to apply it, or sets how updates are handled. |

Slash commands are the Claude Code form. Everywhere else the canaries are invoked the way your agent invokes a skill—by name (`doc-structure`, `doc-grounding`, …) or by just asking for a docs scan.

## 🔧 Configure

Every tool in the series supports two config levels—a global `~/.claude/.coalledger.json` and a per-project config, resolved in this order (first found wins): `.claude/coal/coalledger.json` (the running agent's own dir—the config loader takes no agent-identity signal, so this always collapses onto `.claude` regardless of whether Claude Code or the ported Antigravity adapter is running) → other known agent dirs, `.agents/coal/coalledger.json` → `.gemini/coal/coalledger.json` → two **DEPRECATED** legacy paths, in this order: `.claude/.coalledger.json` (a per-project file, not the global `~/.claude/.coalledger.json` above, which is unchanged), then a root `.coalledger.json` (the pre-2026-08-08 shape)—both still read, no breakage—so a globally-installed skill can be tuned or **shut off per project** (`coalledgerMode: "off"` is the off-switch (clamped safer-value-wins: a project file can quieten it, never raise it over the global value); a project can also disable single canaries or raise the severity floor instead)—a skill you don't need in a given project stops loading (and burning tokens) there. In your project folder, write with `node "<CoalLedger checkout>/scripts/configure.mjs" <flags>` (the project config) or `--global <flags>` (the global layer; a project write refuses a link or junction anywhere on the path from the project root to the config folder, wherever it points, and makes nothing outside the project); a write lands back wherever the config was found, except a config sitting at EITHER legacy path migrates to the project's own agent-dir home on that write (the old file is moved aside to `<legacy path>.bak`, beside it, after the new one is written; a link or a refused move is kept with a warning and exit 1, and a legacy file that cannot be read stops the run before anything is written; a change made while migrating is moved too, warned about, and exits 1; the backup is yours to keep or delete). A settings file that is not valid UTF-8 is refused by name the same way: nothing is written and the run exits 1. A project with no config anywhere yet gets the first agent dir it **already has** on disk (`.claude` → `.agents` → `.gemini`)—never a bare `.claude` planted ahead of an `.agents`/`.gemini` dir that already exists; a project with NONE of the three still gets `.claude`, the same default it got before this fix. Nothing is ever auto-moved on a mere read.

**Which folder is the project folder.** Inside your home folder, the project is the first folder that holds a `.git` or a config file, searching from the session's own folder up, and the search stops at home; a folder in your home that is a link to another place counts by where it really is. Outside your home folder only a folder that holds a `.git` counts, and a folder above the session counts only when you own both that folder and its `.git`; on Windows no folder above counts, because the tool gets no owner. With no such marker, the session's own folder is the project, so start the session at the repository's top folder.

**Deprecation notice.** Both legacy paths above are **DEPRECATED**; the replacement is the canonical `.claude/coal/coalledger.json`. Move the file there, or, in your project folder, run `node "<CoalLedger checkout>/scripts/configure.mjs" <flags>`, which makes that move on its next write (a hook never migrates). They are deprecated as of the release named by the `### Deprecated` entry in [CHANGELOG.md](CHANGELOG.md) and removable no earlier than the next MAJOR—deprecated at a MINOR, removable at a MAJOR, this series' SemVer boundary and never a calendar window. CoalLedger owns the migration. **No runtime deprecation warning is coming:** a hook may print only on its sanctioned channels (Phoenix #13), so this note and the CHANGELOG are where the change is announced. What you will see at runtime is a path report, not a warning: when the config in force was read from a legacy path, the session-start conductor adds one line of context—`[CoalLedger] LEGACY: <path> is a deprecated config path (still read); move it to .claude/coal/coalledger.json`—and a config file sitting at a path nothing reads (for example `.agents/.coalledger.json`, or `coalledger.json` with the leading dot dropped) is reported the same way—`[CoalLedger] IGNORED: <path> is not a config path; canonical = .claude/coal/coalledger.json`—because its settings have no effect. That probe checks a fixed short list of such paths in your project root for a FILE and nothing else (a directory that happens to carry one of those names is not a config, and is not reported); a config anywhere outside it is not reported. A third line covers a winning candidate—project or global—that exists but cannot be read as a config at all (a directory sitting where a file is expected, a FIFO or device file, JSON that fails to parse, a value that parses but isn't a JSON object, or a file this process is denied access to), reported the same way for whichever side failed: `[CoalLedger] UNREADABLE: <path> exists but is not a readable config (<reason>); it was skipped — canonical = <that side's own canonical path>`.

The fourth line, `[CoalLedger] NOT READ: <path>`, names a folder that is outside your home folder and is no longer read, either above your session or the session's own folder, and the project folder now used; it prints once at session start.

The ceiling on those four lines: with `coalledgerMode: "off"` or the conductor disabled (`disabledCanaries`: `"conductor"` or `"all"`) these lines stay silent, a consent gate that stays; run `/coalledger:stats` instead for the config file in force and any such stray file; it says nothing about a folder no longer read.

The keys:

| Key | Default | What it does |
|---|---|---|
| `coalledgerMode` | `auto` | Conductor switch: `auto` = session-start conductor offers the canaries · `manual` = the conductor stays silent, invoke canaries yourself · `off` = the conductor never runs. (Orthogonal: the self-update nudge has its own switch—`updateMode: "off"`—so `manual` silences the *canary offers*, not the periodic update check.) |
| `language` | `auto` | Language for prompts and reports (`auto` \| `th` \| `en` \| `ja` \| `zh` \| `es`); technical terms stay verbatim |
| `disabledCanaries` | `[]` | Canary names to disable (e.g. `["doc-quality"]`); `"conductor"` or `"all"` silences the conductor entirely |
| `severityFloor` | `low` | Report findings at or above this severity (judged by context, never mechanically) |
| `scanEverything` | `false` | Bypass `severityFloor` for this run—report everything down to `low` (does not re-enable a disabled canary, and does not force `quickVsFull` to `full`). An agent-followed instruction, not a code-enforced gate—CoalLedger has no automatic scan-scope cut to bypass in the first place |
| `quickVsFull` | `quick` | Default scan tier for mixed canaries: `quick` = mechanical only (~free) · `full` = adds the semantic layer (paid; always a separate consent) |
| `docLeak` | `true` | The #7 doc-leak canary's gate—a private-only project (docs never published) turns it off |
| `publicMode` | `false` | Treat this project's docs as public-facing (raises leak/grounding stakes in severity context) |
| `docsDriftNudge` | `true` | The off-switch for the quiet [docs memory-drift reminder](#docs-memory-drift-reminder); set `false` to silence it |
| `emDash` | `off` | doc-quality's em-dash typography rule: `unspaced` = the house form `word—word`, so a spaced em-dash is the finding · `spaced` = the inverse · `off` (factory default) = the rule does not run at all—a house choice, never forced on your repo |
| `translationPairs` | `[]` | doc-consistency's mechanical layer: each pair `"source=counterpart"`, paths relative to the project root (e.g. `"README.md=README.th.md"`); empty = the layer reports nothing |
| `updateMode` | `ask` | Self-update behavior at session start (`ask` \| `auto` \| `remind` \| `off`) |
| `updateCheckDays` | `14` | Days between self-update checks/reminders |

Full key reference: every key + default lives in [`scripts/lib/config-schema.mjs`](scripts/lib/config-schema.mjs) and the commented template [`platform-configs/.coalledger.json`](platform-configs/.coalledger.json)—or run `node "<CoalLedger checkout>/scripts/configure.mjs" --help` (every flag, value and default derive from that same schema table, so a key added there is settable and documented from one source).

## Permissions

**Reads** the docs you name (plus the files their links point at, to verify those links) and your `.coalledger.json`—at whichever [config path](#-configure) holds it. The repository pass (doc-standard) lists the project root, `docs/`, `.github/`, `.well-known/` and `LICENSES/`, and reads any `security.txt` and release-notes file it finds there; the translation layer (doc-consistency) runs a read-only `git log` per declared file, from a short-lived folder of its own in the system temp folder that it removes at the end of the run; where it cannot read the project's history itself it reports `translation-undated` and dates nothing. Neither layer writes into the project or sends anything. Outside your home folder the tool also reads the owner of a folder above the session and of its `.git` (metadata only, never their contents). A doc you name is read only through real folders under the project root the run list names, so a doc reached through a linked folder inside the project is refused as unreadable. The session-start conductor also checks whether a file exists at a fixed short list of near-miss config paths in your project root (existence only, never their contents) so it can name one that nothing reads. **The installed skill writes only its own scratch:** two session files in your temp dir, a short-lived git folder in the system temp folder that is removed at the end of the run, a self-update date stamp under `~/.claude/`, a run list the agent writes into a private folder that the engine makes with `--list-path` (`coalledger-<uid>` in the system temp folder, mode 0700; `coalledger` where the platform reports no user id), and reads its paths from; on Antigravity, a once-per-session marker in that same private folder. A `SessionEnd` hook removes this session's two files when the session ends, then sweeps leftovers of those names older than seven days in the temp folder, and the Antigravity markers older than seven days in the private folder (the sweep takes at most 200 per folder a run, and never a link, a folder, or a file of another name). On Antigravity, the conductor sweeps only its own markers in that private folder, on the run that writes one—this is everything the canaries themselves ever touch, and none of it is a doc or a config file. **Runs up to four kinds of thing locally:** the bundled zero-dependency engines (`node ./lib/md-checks.mjs` for doc-structure, `node ./lib/emdash.mjs` and `node ./lib/lang-mechanics.mjs` for doc-quality, `node ./lib/translation-pairs.mjs` for doc-consistency, `node ./lib/repo-standard.mjs` for doc-standard; all read-only), a checkpoint before any fix, which is a copy of the file kept in a checkpoint folder the agent makes fresh for that step in the OS temp folder (a run-unique `coalledger-checkpoint-` name with a random suffix, created exclusively with mode 0700; never the run-list folder), at the file's path relative to the project root, outside the repository, restored on revert and removed, that folder alone, once the step's decisions are applied or declined (never a git stash or commit), and—only if you consent—a documented example a doc claims works, or the `claude plugin update` that the self-update check offers (on a file-copy install it offers to re-copy the files instead).

**A repo checkout adds one more writer, outside the installed skill: `scripts/configure.mjs`** (the config CLI above) is not part of the plugin you install—it ships from no `DIST_ITEM`, so an installed-only user never receives it. Run from a checkout, it writes the project (or, with `--global`, the global) `.coalledger.json` to the value you pass, and—only when migrating a legacy-location config to its new home—moves the old file aside to `<legacy path>.bak`, beside it, after the new one is written (a link at its path is kept, with a warning and exit 1); it removes nothing, and the backup is yours to keep or delete. A config that exists but cannot be read, or is over the read bound, stops the run before anything is written: the run names the file and the error code, leaves the file as it was and exits 1. A read-only config, or a read-only backup path, is refused by name the same way and never replaced, and so is a folder or a link at the config path or the backup path, which the run refuses before any write (exit 1, the file kept as it was); on POSIX a file made read-only after that check is still replaced. Before it makes the config folder it walks every folder between the project root and the target, and a link or junction there (at `.claude`, `.claude/coal`, or the same under `.agents` or `.gemini`) is refused, even when it points inside the project: it exits 1 with a `[refused]` message and creates nothing outside the project. The global write goes to your own `~/.claude` and has no project root to check. It never touches a doc.

**Never edits a doc on its own.** Every fix is a choice-gated menu item you pick, and CoalLedger spawns no subagents, so nothing runs with more power than the session you started. **Network is opt-in only:** the paid Full tier's real-time source verification (doc-grounding, doc-standard) and the self-update check, each consented separately—offline they degrade to `⚠️ unverified`, never a guess.

Full series matrix + the must-fail set: [Permission Matrix](https://github.com/TheColliery/.github/blob/main/PERMISSION-MATRIX.md)

## 📊 Benchmark

Not yet measured—CoalLedger launches unbenchmarked rather than with an invented number. The engine's mechanical layer is fixture-gated in-repo (planted defects found, clean decoys silent—`scripts/verify.mjs` runs it); the digest at [`benchmarks/CoalLedger/RESULTS.md`](https://github.com/TheColliery/.github/blob/main/benchmarks/CoalLedger/RESULTS.md) will fill in from the first dated, versioned run (recall on seeded doc-defect fixtures, canary-by-canary), like every sibling's.

## 🧭 Part of TheColliery

CoalLedger is the **docs-health** member of the mining series:

- [CoalMine](https://github.com/TheColliery/CoalMine)—quality canaries
- [CoalTipple](https://github.com/TheColliery/CoalTipple)—model/effort routing
- [CoalBoard](https://github.com/TheColliery/CoalBoard)—consensus & debate
- [CoalHearth](https://github.com/TheColliery/CoalHearth)—session warm-resume
- [CoalFace](https://github.com/TheColliery/CoalFace)—fan-out discipline
- [CoalWash](https://github.com/TheColliery/CoalWash)—memory defrag
- [CoalGob](https://github.com/TheColliery/CoalGob)—OS-trash delete guard (PUBLIC BETA v0.1.0-beta.1)

Install one, it stands alone; install all, they compose without conflict. CoalMine + CoalLedger form the broad, cheap health layer (code + docs); CoalBoard is the deep verify they escalate the error-not-allowed slice to.

Shared doctrine: Phoenix-13 hooks (zero-dependency, no network, fail-silent), single-source-of-truth config schemas, consent-gated spend, and a strict no-overkill discipline. Series doctrine: [`TheColliery/.github`](https://github.com/TheColliery/.github).

Zero-dependency, offline by default, no API keys—"by default" because the consent-gated Full tier's source verification (doc-grounding, doc-standard) and the self-update check go online; the hooks and the engine never do.

---

## 📄 License

Apache License 2.0. See [LICENSE](LICENSE).
