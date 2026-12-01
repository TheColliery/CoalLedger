// 31a U2 (class i): whether a git spawn ANSWERED. A spawn that hit its deadline, or was killed
// by a signal, has no status and no answer; reading that as "not tracked" or as a pass is the
// defect (a gate that hangs or a hint that vanishes with no word about git). ENOENT (no git on
// this machine) is a different answer and keeps its own branch in each caller.
// BUILD_ONLY: a gate and a CLI use this, no installed hook or skill does (build-plugin.mjs).

// The deadline the gate's git spawns carry. Sized for `git ls-files` and `git check-ignore`
// over this room's tree; a slower machine that exceeds it gets a named FAIL, never a hang.
export const GIT_SPAWN_TIMEOUT_MS = 30000;

// True when the spawn did not answer: its deadline fired (spawnSync sets error.code ETIMEDOUT
// and the signal), or a signal ended a process that ran with no spawn error beside it. An ENOENT
// spawn never starts a process (error.code ENOENT, no signal). An ENOBUFS kill DID start one: it
// returns an error AND a signal, so the `!r.error` guard keeps it out of this predicate and
// lsFilesVerdict reads it as broken (measured 2026-12-01).
export function gitDidNotAnswer(r) {
  return r.error?.code === 'ETIMEDOUT' || (r.signal != null && r.status == null && !r.error);
}

// The `git ls-files` decision for the pointer gate: 'timeout' (no answer), 'broken' (an error other
// than ENOENT, such as an output overflow: the gate names it), 'skip' (git absent, or a git that
// said no with no error: not a repository), 'answered' (exit 0).
export function lsFilesVerdict(r) {
  if (gitDidNotAnswer(r)) return 'timeout';
  if (r.error) return r.error.code === 'ENOENT' ? 'skip' : 'broken';
  return r.status === 0 ? 'answered' : 'skip';
}

// Whether a file is tracked, from one `git ls-files --error-unmatch` spawn: 'tracked' (exit 0),
// 'untracked' (git answered otherwise, or git is absent), 'unknown' (git did not answer).
export function trackedState(r) {
  if (gitDidNotAnswer(r)) return 'unknown';
  return r.status === 0 ? 'tracked' : 'untracked';
}
