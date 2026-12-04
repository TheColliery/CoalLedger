---
name: doc-leak
description: >-
  Docs-health audience-safety scan—PROSE-level sensitive content in a doc meant to be public: internal URLs/hostnames/paths, personal data (names, emails, phone numbers in examples or logs), unpublished plans or roadmaps, private figures (pricing, customers), anything whose audience boundary the doc crosses. Catches LEAKED docs. Explicitly NOT a secret scanner: token-shaped secrets (API keys, passwords, private keys) are gitleaks' job—this canary hunts the sensitive PROSE that token scanners and gitignore both miss. Triggers on: "/doc-leak", "doc-leak", "is this safe to publish", "leak check", "anything private in this doc". Semantic, conservative by design: EVERY finding is SUSPECTED—public-vs-private is the human's judgment, never the tool's. Config-gated via `docLeak` (`.coalledger.json`, the gate reads the clamped value (a project file can turn it off, never back on over a global `false`); default on; a private-only project turns it off).
metadata:
  author: HetCreep <info@thecolliery.org>
---

# Doc-Leak

Answer in the USER'S language; keep technical terms, commands, paths, and check ids verbatim.

Find prose that may cross the doc's audience boundary. EVERYTHING this canary reports is SUSPECTED—the human judges what is actually private.

## Gate
Runs only when `docLeak` is `true` (the default), as the engine below prints it. The engine reads `docLeak` and `publicMode` through the config cascade and prints the CLAMPED value in effect: a project file can turn the canary off, never back on over a global `false`. A project whose docs never leave the machine sets it `false` and this canary stays silent. Run `cd "<skill base dir>" && node ./lib/doc-leak-gate.mjs --list-path`, write the run list with your file tool to the exact path it prints (`{"root": "<absolute project folder>", "docs": []}`), then run exactly `cd "<skill base dir>" && node ./lib/doc-leak-gate.mjs --json --list`. If the engine fails, the canary does not run and says why. `publicMode` (same engine) `true` marks the project's docs as public-facing and raises the stakes of every finding.

## Parameters
- **SCOPE:** named files (default when given) | docs about to be published/committed | whole repo public-facing docs—`.md`/`.mdx`/`.markdown`/`.rst`/`.txt`/`.adoc`/`.asciidoc`/`.org` (confirm first if > 20 files).
- **TIER:** semantic only—Full-tier (paid, always consent-gated). Judging "does this belong in front of this audience" is judgment, not pattern-matching.

## What it hunts (prose-level, past the token scanners)
| class | looks like |
|---|---|
| internal infrastructure | internal URLs, hostnames, machine paths, service names not meant for outside readers |
| personal data | real names, emails, phone numbers, account handles in examples, logs, or screenshots-as-text |
| unpublished intent | roadmaps, launch dates, decisions, or negotiations the project has not announced |
| private figures | pricing, revenue, customer names, internal metrics |

**Deferred to gitleaks:** token-shaped secrets (keys, passwords, certificates). If one is stumbled on anyway, flag it at once as the top item AND recommend a proper secret scan + rotation—but do not claim this canary is that scan.

## Method
1. **Establish the audience** per doc (public repo file, published page, internal note)—from the user or the doc's placement; unknown → treat as public and say so.
2. **Scan prose against the table.** Conservative bias: when unsure whether something is sensitive, FLAG it as SUSPECTED with the reason—a false flag costs a glance, a miss costs an incident.
3. **No CONFIRMED tier exists here:** detection can be certain ("this IS an email address") but sensitivity never is—every finding ships as SUSPECTED for human judgment. Severity is the human-judged stake IF private (personal data / a live secret = CRITICAL; internal infrastructure = HIGH; unpublished intent = MEDIUM-HIGH), then honor `severityFloor`. `scanEverything: true` bypasses the floor this run—report everything down to `low`—and say so: state that `severityFloor` was bypassed, never that every scope cut was bypassed (this canary has none to bypass).

## Escalation boundary
Whether the doc's CLAIMS are right is doc-grounding; this canary only asks "should this audience see it". Legal/regulatory exposure questions go to the human (and their counsel), never adjudicated here.

## Grants & denials (CLASSIFY-BLOCK)
| class | step it powers | grant | on denial |
|---|---|---|---|
| read | scan prose against the audience-boundary table | `Read`·`Grep`·`Glob` | refuse that file, report it unscanned—never a false clean bill |
| write | Propose redactions (approved per item) | `Write`·`Edit` (·`Bash`—checkpoint by copying the file aside into the fresh checkpoint folder of the apply step) | report + courier the intended change to the dispatcher; never claim applied—a "redacted" that was never written is a shipped secret |

A denial reaches the WORKER as a visible message and propagates NO further—not to the dispatcher, not as a catchable condition. Every row above states a branch or an explicit death; a step that dies says so in the output. Never report a denied step as done, skipped, or clean.

## Output
| # | path:line | class | excerpt (redact the sensitive part) | stake if private | suggested action |

All findings SUSPECTED. Redact within the report itself—a leak report must not re-leak.

**Reporting:** call `ReportFindings` when callable—`file`/`line` MUST be the defect site (`summary`/`failure_scenario` carry the redacted excerpt, never the raw sensitive text); an unresolvable line reports your best guess, named imprecise in the wrap-up, never dropped. Severity prefixed in `summary` (e.g. `[HIGH] …`) per the stake-if-private rule above, ranked most-severe first, **every finding as `verdict: PLAUSIBLE`**—doc-leak has no CONFIRMED tier, full stop, no conditional; chat then carries only the wrap-up line (counts · overflow past 32) + the fix menu, never a restatement. Not callable → the table above, unchanged. **No safe-fix class exists here**—every redaction is a content decision, so an Apply-fixes click degrades to the Let-me-pick / propose-redactions path below, never an auto-apply. After any fix round, re-report the same findings with `outcome: fixed`/`skipped`/`no_change_needed`.

## Fix mode (choice-gated)
After any report in an interactive session you **MUST** present this menu via your question tool (skip only when findings are zero or no user is present). NEVER auto-fix a live doc—every redaction is a content decision.

- **Propose redactions:** show each finding with a proposed replacement (placeholder, generalization, or removal); the user approves per item; apply with a checkpoint first (copy the file aside into a checkpoint folder the agent makes fresh for this apply step in the OS temp folder (a run-unique name, `coalledger-checkpoint-` plus a random suffix, created exclusively with mode 0700; never the run-list folder and never named like it), at the file's path relative to the project root, never inside the repository and never loose in the temp folder—never git stash or git commit, which take the user's unrelated changes too; that copy holds the text being redacted, so it must never sit in the working tree; restore from it on revert, and remove that checkpoint folder, and only it, once the approved redactions are applied or declined).
- **Let me pick:** list findings; the user selects.
- **Report only:** exit unchanged.

## Multilingual
Sensitivity is judged in the doc's own language (personal data and internal names look different per language and culture). A poorly-handled language degrades to low-confidence flags, never silence—conservative bias holds hardest where confidence is lowest.

## Problem report
If this canary misbehaves, OFFER to file it at <https://github.com/TheColliery/CoalLedger/issues> with a user-reviewed summary—never auto-submit. A problem report about this canary must itself carry NO doc content—mechanical facts only.
