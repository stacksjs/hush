# Contributing to Hush

Thank you for contributing to Hush!

## How to Contribute

### Reporting Bugs & Suggesting Enhancements

- Check existing [Issues](https://github.com/stacksjs/hush/issues) first to avoid duplicates.
- Include your macOS version, Hush version, and clear reproduction steps (including which conferencing or browser client was sharing).

### Code Contributions

1. Fork the repository and create a branch (`git checkout -b feat/your-improvement`).
2. Keep application code in **STX** and **TypeScript** — do not add Swift or Kotlin to this repository. Platform capabilities belong in Craft and `@stacksjs/desktop`.
3. Keep `src/core/` platform-free with no imports outside `src/core/`.
4. Keep the packaged `Hush.app` bundle under the 4 MiB budget.
5. Run linting and verification before opening a PR:

```sh
bun install --frozen-lockfile
bun run lint
bun run verify
```

## Style & Commits

- Lint and format with **Pickier** (`bun run lint`, `bun run format:fix`).
- Use [Conventional Commits](https://www.conventionalcommits.org/):
  - `feat:` — a new feature
  - `fix:` — a bug fix
  - `docs:` — documentation updates
  - `refactor:` — code restructuring without behavior change
  - `test:` — adding or updating tests
  - `chore:` — tooling, dependencies, or asset updates

See [DEVELOPMENT.md](DEVELOPMENT.md) and [README.md](../README.md) for architecture and native testing details.
