# SCRIBE name and command migration

SCRIBE means **Source-grounded Code Reference & Intelligent Bookkeeping Engine**. Its tagline is *Your code tells the story. SCRIBE makes it readable.* The canonical project is [Geeboh/SCRIBE](https://github.com/Geeboh/SCRIBE).

## What changes

Use `/scribe` in OMP and `scribe` for the standalone command where the installed release provides it. Existing `/documenter`, `omp-documenter` package and skill identifiers, and `documenter_state` tool remain compatibility interfaces. Existing installation paths and distribution wrapper filenames may also retain `omp-documenter`; do not rename or remove them manually. Start a new OMP session after installing or updating so it discovers the linked extension.

Published documentation remains under `docs/documenter/` by default. SCRIBE does not move or rename published pages as part of this identity change. A configured destination remains in effect.

## Install, update, and uninstall

Use the project’s GitHub repository and follow the release installer instructions in [README](../README.md). The installer currently retains legacy package and wrapper naming for compatibility. Updating replaces only the owned installation; uninstalling removes the owned extension and link, not project state or published documentation.

## Upgrade reconciliation

An update activates one SCRIBE installation and records an installation receipt. Owned obsolete versioned installations are removed only when their package marker and version match. Unknown or user-managed directories remain untouched.

The updater retains a verified rollback backup under `~/.local/share/scribe-install-backups/`. It does not delete `.documenter` project state or its retained migration backup.

Inspect installation candidates with:

```bash
scribe doctor --legacy --root /path/to/project
scribe doctor --cleanup --dry-run --root /path/to/project
scribe doctor --cleanup --root /path/to/project
```

Cleanup removes only verified owned duplicate installations. Run the dry run first. Repeated cleanup is idempotent.

## Project state migration

Fresh mutating operations use `.scribe/`. Read-only operations do not create state. If valid legacy state exists only in `.documenter/`, the supported migration preserves its contents and records a durable migration receipt before switching to canonical state. The legacy directory remains in place as retained read-only history; SCRIBE does not delete it.

If both `.scribe/` and `.documenter/` exist and the implementation cannot prove that they are the same migrated state, stateful operations stop with a conflict. Do not merge, rename, copy over, or delete either directory by hand. Use the recovery guidance in [state migration](STATE-MIGRATION.md).

The migration applies to SCRIBE state only. It does not change `docsRoot`, move published pages, or rewrite project configuration outside the state directory.

## Host and dashboard limits

The package provides the OMP extension interfaces documented here, but a successful local check does not establish compatibility with every OMP host or dashboard. Interactive host behavior, dashboard availability, and host-specific command discovery must be described as unverified unless a qualification receipt for that exact host and version exists. The legacy plugin and tool identifiers remain available to reduce compatibility risk.
