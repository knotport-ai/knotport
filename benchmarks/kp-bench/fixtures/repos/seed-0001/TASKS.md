# Seeded Fixture Tasks (seed-0001)

Deterministic multi-module repository generated for KP-Bench orchestration tasks.
Run `node --test` (no external package install required) to verify module contracts.

## Module Dependency Graph

- `src/contracts.mjs` -> shared validation and money helpers
- `src/pricing.mjs` -> depends on `src/contracts.mjs`
- `src/inventory.mjs` -> depends on `src/contracts.mjs`
- `src/ledger.mjs` -> depends on `src/contracts.mjs`
- `src/order-service.mjs` -> depends on `contracts`, `pricing`, `inventory`, and `ledger`

## Seed Configuration

- Currency: `CAD`
- Tax rate: `1195` bps
- Bulk discount threshold: `5` units (`1168` bps)
