# SCRIBE

**Source-grounded Code Reference & Intelligent Bookkeeping Engine**

*Your code tells the story. SCRIBE makes it readable.*

SCRIBE is the documentation intelligence extension for Oh My Pi (OMP). Its skill investigates a repository and writes human-readable documentation. Its deterministic engine inventories files, validates evidence locations and hashes, tracks coverage, and protects existing documentation during publication.

## Install

Install the latest release from [Geeboh/SCRIBE](https://github.com/Geeboh/SCRIBE) with Node.js 26.13.1 or later, OMP, npm, and curl:

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/SCRIBE/main/distribution/omp-documenter-install.sh | bash
```

The installer verifies the release checksum, installs the owned package, and links it to the user OMP profile. Start a new OMP session, then run `/scribe initial`.

Update an owned installation with:

```bash
/tmp/omp-documenter-install.sh --update
```

Uninstall the owned extension without deleting project state or published documentation:

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/SCRIBE/main/distribution/omp-documenter-uninstall.sh | bash
```

The release keeps `omp-documenter` package and wrapper names for compatibility. See [name and command migration](docs/SCRIBE-MIGRATION.md) before changing existing installations.

During an update, SCRIBE keeps one active implementation, retains a verified rollback backup, and removes only verified owned duplicate installations. Use `scribe doctor --legacy` to inspect candidates and `scribe doctor --cleanup --dry-run` before cleanup.

## Start here

From an OMP session at the repository root:

```text
/scribe initial
```

Use `/scribe maintain` after code changes. The guided workflow is `/scribe wizard`; `/scribe wizard yolo` uses autonomous defaults while retaining its required settings form.

For a one-session load, use `omp --extension /absolute/path/to/installed/package`. For standalone integrity and recovery operations, use the installed `scribe` command:

```bash
scribe status --root /path/to/project
scribe check --root /path/to/project --strict
scribe doctor --root /path/to/project
```

## Everyday commands

| OMP command | Purpose |
| --- | --- |
| `/scribe initial` | Inventory scope, investigate, document, and report gaps. |
| `/scribe maintain` | Reassess changed source and update documentation safely. |
| `/scribe status` | Inspect current coverage and attention items without changing state. |
| `/scribe check` | Check integrity, freshness, page changes, and supported local links. |
| `/scribe check --strict` | Also enforce defined review and documentation coverage. |
| `/scribe doctor` | Inspect state, locks, and incomplete operations. |
| `/scribe resume --run-id RUN_ID` | Resume the named interrupted run. |
| `/scribe archives` | List retained archives. |
| `/scribe restore --archive-id ARCHIVE_ID` | Restore from a reviewed archive. |

`scribe` is the standalone command. `/documenter` and `omp-documenter` remain compatibility aliases and identifiers. The legacy `documenter_state` tool remains available to existing OMP integrations.

## State and published documentation

New mutating operations use `.scribe/`. Read-only operations do not create state. Valid `.documenter/` state migrates safely, with a durable receipt, and remains retained read-only. If both directories exist without a receipt proving their relationship, SCRIBE stops with a conflict. Do not merge or delete either directory manually. See [state migration and recovery](docs/STATE-MIGRATION.md).

Published pages remain under `docs/documenter/` by default, or under the configured destination. State migration does not move published pages.

## Documentation

- [User guide](docs/USER-GUIDE.md)
- [SCRIBE identity migration](docs/SCRIBE-MIGRATION.md)
- [State migration and recovery](docs/STATE-MIGRATION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Engine reference](docs/ENGINE.md)
- [Validation and limits](docs/VALIDATION.md)
- [Roadmap](docs/ROADMAP.md)
- [OMP skill](skills/omp-documenter/SKILL.md)

## Limits

A passing mechanical check verifies only its implemented integrity conditions. It does not prove semantic correctness, exhaustive symbol discovery, example execution, or security. Local checks do not qualify every OMP host or dashboard. Treat interactive host and dashboard support as unverified unless a receipt covers the exact environment.
