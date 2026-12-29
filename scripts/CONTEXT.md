# Test runner

**Inputs** · Work in `run-tests.mjs`. See `../package.json` for the test command.

1. Bundle `../tests/engine.test.ts` with esbuild.
2. Forward the Node test process exit code and clean up the temporary bundle.

**Output and check** · Run `npm.cmd test` and check the Node test summary.
