# Hush Development Guide

Hush is a Buddy-managed macOS menu-bar application built with **STX**, **TypeScript**, and **Craft**. Application source lives in this repository; native platform APIs and runtime packaging live in Craft (`~/Code/Tools/craft`), `@stacksjs/desktop` / `@stacksjs/stx` (`~/Code/Libraries/stx`), Buddy (`~/Code/stacks`), and Pantry (`~/Code/pantry`).

## Requirements

- macOS 13.0 or later
- Bun 1.3+ and Pantry
- macOS Command Line Tools (SDK + `codesign`, `iconutil`, `sips`)

## Local Workflow

```sh
bun install --frozen-lockfile
bun run dev       # provisions the pinned Craft runtime and launches Hush
bun run build     # builds dist/Hush.app
bun run package   # builds dist/Hush.app and dist/Hush-<version>.dmg
```

## Verification & Quality

Use Pickier for linting and formatting, and run the full verification suite before pushing:

```sh
bun run lint
bun run typecheck
bun run test:unit       # platform-free policy, preferences, statistics, tray & controller tests
bun run test:e2e        # compiled bundle in a DOM against a deterministic bridge
bun run test:native     # real WebKit + Craft native bridge, tray & size checks
bun run test:native:app # LaunchServices check with 65-second hidden-WebKit background timer
bun run verify          # build, typecheck, unit, e2e, native, and native:app
```

## Architecture

- `src/core/` — platform-free decision engine, preferences, statistics, tray & hero presentation (zero imports outside `src/core/`)
- `src/runtime/` — `HushController` wiring screen-sharing detection, Focus shortcuts, permissions, and Application Support storage
- `src/client/` — popover DOM bindings, keyboard shortcuts, and dynamic menu-bar tray integration
- `src/app.stx` — STX popover UI template
- `craft.config.ts` — native app bundle configuration (`trayPopover: true`, `LSUIElement: true`, macOS 13.0+)
- `pantry.json` — pinned Craft runtime revision, capabilities, CI checks, and release policy

## Continuous Integration & Releases

- `.github/workflows/ci.yml` delegates to Pantry's versioned `native-check.yml` workflow on `macos-15`, running lint, typecheck, unit tests, native build, E2E, `test:native`, and `test:native:app`.
- `.github/workflows/release.yml` triggers on `v*` tags and builds, signs, notarizes, and staples a draft DMG release via Pantry.
- Cut releases with `bun run release:patch`, `bun run release:minor`, or `bun run release:major`.
