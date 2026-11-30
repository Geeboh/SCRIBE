# Documenter Intelligence Overhaul

DIO adds source-grounded intelligence to Documenter without requiring Tersio.

## Use intelligence

Run the provider probe first.

```bash
node scripts/documenter.mjs intelligence --root . --operation probe
```

The probe reports canonical repository identity, the source snapshot, supported operations, and the selected provider. Native source analysis is the safe fallback. Tersio CodeGraph status is optional and remains discovery-only when source freshness cannot be proven.

Query a bounded symbol result through a JSON input file.

```json
{
  "operation": "query",
  "provider": "native",
  "query": {
    "operation": "symbolSearch",
    "args": { "query": "authenticate" },
    "maxResults": 20,
    "deadlineMs": 5000
  }
}
```

```bash
node scripts/documenter.mjs intelligence --root . --operation query --input query.json
```

Use `plan` for changed-claim decisions. Use `ledger` for source-linked claims and unknowns. Use `coverage` for category denominators. Use `diagnostics` to inspect a support ZIP offline.

## Open the dashboard

Start the loopback control plane with an ephemeral token.

```bash
node scripts/documenter-dashboard.mjs --root .
```
Pass `--lan --token <long-token> --key server-key.pem --cert server-cert.pem` only when TLS files and intentional LAN access are available. The API requires bearer authentication and same-origin checks for mutations. Filesystem roots remain server-side allowlisted. Loopback mode needs no certificate.


## Safety boundary

Documenter never initializes, synchronizes, repairs, deletes, or writes a Tersio CodeGraph store. A graph relationship is structural evidence. Direct source or test evidence is required before a claim becomes verified.

Overhaul and frontpage writes keep their existing preview, archive, expected-hash, atomic-promotion, conflict, and restore lifecycle. Manual pages stay protected unless an explicit mode authorizes replacement.

## Known limits

The current Tersio transport exposes status, not a stable programmatic query contract. DIO therefore does not treat Tersio status as verified source evidence. Dynamic dispatch, generated code, reflection, and unsupported languages remain explicit limits of native symbol analysis.
