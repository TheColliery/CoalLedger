// Test-only shim: project-root-owner.test.js requires './project-root.js' (CoalHearth's file name). The shipped name is project-root.cjs; this shim is NOT shipped (BUILD_ONLY_LIB_NAMES in scripts/build-plugin.mjs).
module.exports = require('./project-root.cjs');
