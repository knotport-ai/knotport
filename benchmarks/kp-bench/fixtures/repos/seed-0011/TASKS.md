# Parallel Multi-Worktree Orchestration Tasks (seed-0011)

Deterministic 6-task multi-module repository for Track C1 orchestration benchmarks.
Two task pairs modify overlapping modules (conflict risk) and one pair has a semantic
contract dependency (`T1-contract-type-change` -> `T6-ledger-consumer-update`).

## Parallel Task Graph

1. `T1-contract-type-change`: export `CONTRACT_SCHEMA_VERSION = 2` and `formatMoney(cents, currency)` in `src/contracts.mjs`.
2. `T2-pricing-tax-cap`: export `applyTaxCap(taxCents, maxTaxCents)` in `src/pricing.mjs` (overlaps `src/pricing.mjs` with T3).
3. `T3-pricing-rounding-mode`: export `roundCents(amount, mode)` in `src/pricing.mjs` (overlaps `src/pricing.mjs` with T2).
4. `T4-inventory-restock`: add `restock(sku, quantity)` on `InventoryStore` in `src/inventory.mjs` (overlaps `src/inventory.mjs` with T5).
5. `T5-inventory-low-stock-alert`: add `listLowStock(threshold)` on `InventoryStore` in `src/inventory.mjs` (overlaps `src/inventory.mjs` with T4).
6. `T6-ledger-consumer-update`: import `formatMoney` from `./contracts.mjs` and add `formatEntry(entry)` on `OrderLedger` in `src/ledger.mjs` (depends on T1).
