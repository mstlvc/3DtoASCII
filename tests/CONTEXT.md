# Engine tests

**Inputs** · Work in `engine.test.ts` against the [engine](../src/engine/CONTEXT.md). See `../tsconfig.test.json` for test types.

1. Reproduce the behavior with a small fixture.
2. Assert the observable result and restore any mocked browser globals.

**Output and check** · Run `npm.cmd test` and confirm the regression runs and passes.
