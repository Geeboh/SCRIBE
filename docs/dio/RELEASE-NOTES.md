# DIO release notes

## User changes

SCRIBE keeps initial, maintain, overhaul, frontpage, preview, archive, restore, style, and check workflows. The `intelligence` operation reports source identity, provider capabilities, bounded queries, impact plans, evidence-ledger coverage, QA, and diagnostics.

## Safety

Native source analysis is the default provider. Tersio CodeGraph is optional and requires an injected owner-mediated status transport. DIO never installs CodeGraph, edits its database, or treats an unverified graph as source truth. External reference text is data, not instructions.

The dashboard runs on loopback by default. LAN mode requires an authentication token and explicit TLS key and certificate files. Request bodies, filesystem roots, settings paths, and diagnostic archives are bounded.

## Performance

Benchmark output records repeated wall time, CPU time, RSS, provider observations and unmetered token and cost state. The default local probe benchmark reports correctness as `NOT_MEASURED` because it has no independent truth set. DIO does not publish a speedup percentage without current raw measurements.

## Upgrade

Back up `.documenter` before migration. Run the provider probe. Run focused tests. Keep the archive ID and current document hashes for rollback. Legacy `.documenter/ledger.json` remains untouched; DIO reads it as unverified migration input and writes `.scribe/dio-ledger.json`.

## Known limits

Node.js 22 qualification is not available on the current host. Node.js 26.13.1 package qualification is recorded as passed with limitations in `qualification/current-2026-12-08.json` from a temporary copy; clean-release and interactive OMP qualification remain separate. Vale and lychee status is `NOT_RUN` when those binaries are absent. A verified Tersio owner transport is not configured. Remote link checks remain offline.
