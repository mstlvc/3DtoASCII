# Studio project

**Inputs** · Work from `package.json` and `vite.config.ts`. See `.github/workflows/ci.yml` for CI, `public/THIRD_PARTY_NOTICES.txt` for asset notices, and `docs/` for README artwork/screenshots. Skip generated `dist/` and `node_modules/`.

1. Follow [the app](src/CONTEXT.md) to the UI or renderer.
2. Use [engine tests](tests/CONTEXT.md) for regressions and [the runner](scripts/CONTEXT.md) for test infrastructure.

**Output** · Vite builds the app into `dist/` and copies `public/` verbatim.

**Check** · Run `npm run typecheck`, `npm test` and `npm run build` from the root.
