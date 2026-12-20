# AGENTS.md

This repository is a downstream fork of the upstream [Immich](https://github.com/immich-app/immich) project. Because upstream Immich is very active, syncing and merging upstream updates is a frequent workflow. Follow the fork-specific rules below first; the original upstream `AGENTS.md` is preserved below for reference (FYI).

## Fork & Downstream Rules

### Merging Upstream Changes & Resolving Conflicts

- **Prefer upstream for infrastructure, dependencies, and chores**: When a conflict involves infrastructure, build/tooling config, underlying package/dependency updates, or `chore` changes without user-facing impact, adopt the upstream changes as much as possible.
- **Preserve downstream custom changes**: Keep this fork's custom changes intact as much as possible while adapting them to upstream refactors. Before resolving conflicts in areas touched by downstream features, check the `designs/` directory for design docs describing our custom behavior, schema/migrations, and merge preservation checklists.
- **Escalate feature-level conflicts**: If there is a clear feature-level conflict (where upstream behavior and downstream behavior directly clash or require a product/behavioral decision), stop and alert the user so they can decide what the intended behavior should be.

### Documenting Major Changes

- When implementing any major change in this fork (either a user-facing feature change or a server-side behavior change), always add a design document in the `designs/` directory following the naming convention and guidelines in `designs/AGENTS.md`.

---

## Upstream Immich AGENTS.md (FYI)

> **FYI:** Everything below this line comes from the upstream Immich repository's `AGENTS.md` and is kept here for reference. Upstream contribution/PR policies (such as PR restrictions or feature freezes) apply to upstream contributions rather than this fork, while the repository layout, `mise` tasks, generated-file rules, and skills remain useful reference.

Immich monorepo: `server/` (NestJS API + job workers), `web/` (SvelteKit SPA), `mobile/` (Flutter), `native/` (Rust core for mobile), `machine-learning/` (FastAPI + ONNX), `e2e/` (API + Playwright tests), `packages/` (`@immich/sdk`, `@immich/cli`, plugin SDK/core, release scripts), `open-api/`, `i18n/`, `docs/`. Before changing code in `server/`, `web/`, `mobile/`, `native/`, `machine-learning/` or `e2e/`, read that folder's `AGENTS.md`.

## Rules

- No PRs of LLM-generated code; the human contributor must understand and be able to explain every change (see `CONTRIBUTING.md`).
- Do not generate PR titles, descriptions, issue text, review comments or discussion answers. Translating human-written text is fine.
- Never work on issues labelled `good first issue`; those PRs are closed automatically.
- Run every build, lint, test and codegen task through mise: `mise //<dir>:<task>`, root tasks as `mise //:<task>`. `mise tasks ls --all` lists them.
- Never hand-edit generated files: `open-api/immich-openapi-specs.json`, `packages/sdk/src/fetch-client.ts`, `mobile/generated/openapi/`, `server/src/queries/*.sql`, and Dart codegen (`*.g.dart`, `*.drift.dart`, `*.freezed.dart`, `router.gr.dart`, `lib/generated/`, `lib/platform/*.g.dart`).
- Only edit `i18n/en.json`; the other locale files come from Weblate.
- Do not add code comments. Make the code self-explanatory through naming and structure instead.
- PR titles are conventional commits. Keep a PR to one focused change.
- Sharing/asset ownership and external libraries are feature-frozen: bug fixes only.
- Renaming or removing a docs page requires an entry in `docs/static/_redirects`.

## Skills

- **Regenerate the API clients**: after any change to a server controller or DTO, run `mise //:open-api`. It rebuilds the server, rewrites the OpenAPI spec, regenerates the TypeScript SDK and the Dart client. The CI job "OpenAPI Clients" fails if this is stale. If a response field became required, the Dart client also needs a backward-compatibility patch in `open-api/patch`, checked by `flutter test test/openapi_patches_coverage.dart` (job "check-mobile-patches").
- **Add a translation string**: add the key to `i18n/en.json`, then run `mise //:i18n:format-fix` so the file stays key-sorted (CI job "Test i18n" fails otherwise). For the mobile app also run `mise //mobile:translation`. Web keys are typed against `en.json`, so the key must exist before `tsc` passes.
