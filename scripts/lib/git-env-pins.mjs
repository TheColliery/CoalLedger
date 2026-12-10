// This room's pins for the canon git-spawn census (scripts/lib/git-env-census.mjs, adopted by blob id from the .github canon, 09a commit B).
// A pin is { rel, blob, why }: it hides ONE file from the census while the file's git blob id (line endings read as LF) equals `blob`, so the first edited byte re-arms
// the census on that file. Each row below was MEASURED one at a time against the real file (scratchpad/09a/pins-measure.mjs): with the pin out, the census refuses
// exactly that file, and the findings quoted in `why` are the reason it stays. A file this room can fix is fixed, never pinned (verify.mjs and verify.test.mjs were
// fixed in the same commit; secret-gate.test.mjs came out of the list when the canon rewrote it to named keys, and secret-scan.test.mjs came out when the room took Bankfire's source copy a0319dcd, 09b).
// Dev-only: nothing in the shipped plugin imports this file, so it is a BUILD_ONLY lib.
export const ROOM_GIT_ENV_PINS = [
  {
    rel: 'scripts/lib/git-env.test.mjs',
    blob: '4aede6cb91de2ba264252645f1cfa2048135c5fc',
    why: 'the hazard proof: three spawns (the fixture half, the bare-flip capability probe and the victim half) feed a deliberately poisoned, unguarded GIT_DIR to reproduce the real incident (CWK-133); the census refuses all three (lines 99, 120, 144), which is the point of the test',
  },
  {
    rel: 'scripts/secret-gate.mjs',
    blob: '56141aa7f11aafa16f56a3da8ffb1628307fe42a',
    why: 'the canon secret gate, re-copied byte for byte at .github 3496ac2a (45e2; the old pin was 675818d0 at 3973e88): it keeps GIT_INDEX_FILE and GIT_CEILING_DIRECTORIES by design (commit mode reads the commit\'s own index, which a hook names through that variable), so its gitEnv() copies process.env minus the other GIT_ names; the census refuses its one execFileSync (line 78, gitIn) and the canon ships the same blob',
  },
  {
    rel: 'scripts/front-door-links.test.mjs',
    blob: '372d0a336f84eec525363f1caeed309d1f1f4e2e',
    why: 'the canon front-door-links test, byte-equal to .github 3496ac2a (45e2; a copy this room cannot fix room-side, the same carve-out as the canon copies above): four fixture spawns (lines 180, 258, 269, 285) run git with childEnv() (lines 123-127): an allowlist of six system keys, the two FRONT_DOOR_LINKS_* timeouts, the caller\'s extra and a sandbox HOME and temp, so no GIT_* key of the caller reaches the child (line 180 adds only GIT_CEILING_DIRECTORIES); the census reads that helper neither as gitEnv() nor as an inline allowlist and refuses the four sites by shape, so the pin exempts exactly this blob',
  },
];
