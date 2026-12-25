---
description: CoalLedger self-update—check for a newer version and offer to apply it, or set how updates are handled.
---

Kind-1 self-update—the **agent** verifies (online), the **hook** only schedules (it never networks). If git/network is unavailable, say so and suggest updating manually later (never assume either exists).

1. **Check.** Web-check the latest published CoalLedger tag (any means available—the GitHub releases/tags page or API) vs the installed `version` in `.claude-plugin/plugin.json`.
2. **Offer (consent-gated—the only token spend).** Newer available → OFFER `claude plugin update coalledger@coalledger` (then restart); on a file-copy install, offer to re-copy the updated files instead. Already current → say so in one line.
3. **Cadence.** Save the pick (no forced check—the chosen mode drives future sessions): set `updateMode` (and `updateCheckDays` if asked) in the GLOBAL config file `~/.claude/.coalledger.json` (the one under `CLAUDE_CONFIG_DIR` if that is set) with your edit tool; nothing is run for it. In a source checkout of CoalLedger, its configure script, run by its full path with the flag `--global` and the same pick, does the same. `auto` lets this check run when due without re-asking; `off` silences it entirely.
