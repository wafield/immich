# designs/AGENTS.md

## Purpose

This directory stores LLM-generated design documents describing major custom feature changes made to this Immich repository that differ from the upstream Immich project.

These documents exist so that AI agents and human contributors can:

1. Understand the motivation, architecture, schema changes, and edge cases behind each custom feature without reverse-engineering git history.
2. **Preserve these custom feature changes when pulling, merging, or rebasing upstream Immich updates.** Whenever upstream changes conflict with or refactor code touched by any document in this directory, consult the relevant design document(s) and ensure that all custom schema definitions, database migrations, triggers, backend logic, frontend behaviors, and tests remain intact and compatible.

## Naming Convention

Every design document in this directory must be named using the format:

`YYYY-MM-DD <brief description of the change in a few words>.md`

Example:
- `2026-12-06 deleted asset tombstone to prevent re-uploads.md`
- `2026-12-06 directly delete missing external library assets.md`

## Document Guidelines

When adding a new design document, include:

- **Overview & Motivation**: What problem the change solves and how it differs from upstream Immich.
- **Data Schema & Migrations**: Tables, columns, indexes, constraints, trigger functions, migration filenames, and `ORDER` entries (if applicable).
- **Key Code Changes**: Exact file paths, symbol names, and behavioral details across backend, frontend, and tests.
- **Interactions & Edge Cases**: How the feature interacts with related flows (e.g., trash, external libraries, Live Photos, duplicates, client sync).
- **Upstream Merge Preservation Checklist**: Concrete invariants and files to verify after pulling upstream updates.
