# Upgrade and rollback

1. Run `scribe intelligence --root . --operation probe`.
2. Preserve `.documenter` and let SCRIBE migrate it to `.scribe` through the supported state resolver.
3. Run the migration or release check in dry-run mode.
4. Run the focused tests and inspect the compatibility matrix.
5. Apply a release only after the archive and expected-hash checks pass.

SCRIBE state is owned by the project. Ledger writes use a version check, a temporary file, `fsync`, and atomic rename. A concurrent writer fails with `DOCUMENTER_LEDGER_VERSION_CONFLICT`.

To roll back documentation, use the existing restore operation with the archive ID and expected current hashes. Restore conflicts are reported instead of replacing newer human edits. Never roll back a Tersio CodeGraph store. Disable the optional provider and use native analysis instead.

The current release does not publish, tag, push, install packages, or start a network installer automatically.
