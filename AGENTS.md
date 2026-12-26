# Readable

The source of `@pollium/readable`, `@pollium/readable-react` and `@pollium/readable-contracts`
(`packages/`), and of readable.pollium.io (`docs/`). The guides that ship with the packages are
`packages/server/AGENTS.md` and `packages/react/AGENTS.md`: keep them true when the code changes.

- **No automated tests.** Do not add test files, test runners or test dependencies. Verify with
  `pnpm typecheck`, `pnpm lint`, `pnpm build` and by running an app on the change.
- `vitest` stays in `packages/server` only because its exported `testing/` helpers import it, for apps
  outside this repository.
