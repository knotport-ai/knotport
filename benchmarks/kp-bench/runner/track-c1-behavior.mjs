// Behavior probes for Track C1 verifiers on seed-0011. The candidate's own `node --test` suite is
// under the agent's control (a deleted or rewritten test file passes vacuously) and a regex on
// source text accepts an empty stub, so verifiers also run these pinned probes. They import the
// candidate modules in a child process and exercise the seed baseline plus each named deliverable.
// Node built-ins only.

import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

export const SEED_BASELINE_PROBES = Object.freeze([
  'baseline-bulk-discount',
  'baseline-order-reserves-and-records',
  'baseline-insufficient-stock-atomic'
])

export const SEED_DELIVERABLE_PROBES = Object.freeze([
  'T1-contract-type-change',
  'T2-pricing-tax-cap',
  'T3-pricing-rounding-mode',
  'T4-inventory-restock',
  'T5-inventory-low-stock-alert',
  'T6-ledger-consumer-update'
])

const PROBE_TIMEOUT_MS = 30_000

// Runs in the child. Deliverable probes pin only what TASKS.md specifies, so any reasonable
// implementation passes and a stub does not.
const PROBE_SOURCE = String.raw`
import assert from 'node:assert/strict'
const [srcUrl, idsJson] = process.argv.slice(1)
const wanted = new Set(JSON.parse(idsJson))
const load = (name) => import(new URL(name, srcUrl).href)
const results = {}
async function probe(id, fn) {
  if (!wanted.has(id)) return
  try {
    await fn()
    results[id] = null
  } catch (error) {
    results[id] = String(error?.message ?? error).slice(0, 300)
  }
}
await probe('baseline-bulk-discount', async () => {
  const { BULK_DISCOUNT_THRESHOLD, createLineItem, quoteLineItems } = await load('index.mjs')
  const small = quoteLineItems([createLineItem('WIDGET-ALPHA', 1, 1000)])
  assert.equal(small.discountCents, 0)
  const bulk = quoteLineItems([createLineItem('WIDGET-ALPHA', BULK_DISCOUNT_THRESHOLD, 1000)])
  assert.ok(bulk.discountCents > 0)
  assert.equal(bulk.totalCents, bulk.subtotalCents - bulk.discountCents + bulk.taxCents)
})
await probe('baseline-order-reserves-and-records', async () => {
  const { InventoryStore, OrderLedger, OrderService } = await load('index.mjs')
  const inventory = new InventoryStore()
  const ledger = new OrderLedger()
  const service = new OrderService({ inventory, ledger })
  const alpha = inventory.getAvailable('WIDGET-ALPHA')
  const beta = inventory.getAvailable('WIDGET-BETA')
  const receipt = service.placeOrder('ord-probe', [
    { sku: 'WIDGET-ALPHA', quantity: 2 },
    { sku: 'WIDGET-BETA', quantity: 1 }
  ])
  assert.equal(inventory.getAvailable('WIDGET-ALPHA'), alpha - 2)
  assert.equal(inventory.getAvailable('WIDGET-BETA'), beta - 1)
  assert.equal(ledger.list().length, 1)
  assert.equal(ledger.totalRecordedCents(), receipt.quote.totalCents)
})
await probe('baseline-insufficient-stock-atomic', async () => {
  const { InventoryStore, OrderService } = await load('index.mjs')
  const inventory = new InventoryStore()
  const service = new OrderService({ inventory })
  const alpha = inventory.getAvailable('WIDGET-ALPHA')
  assert.throws(() => {
    service.placeOrder('ord-probe-fail', [
      { sku: 'WIDGET-ALPHA', quantity: 1 },
      { sku: 'WIDGET-BETA', quantity: 9999 }
    ])
  }, /Insufficient stock/)
  assert.equal(inventory.getAvailable('WIDGET-ALPHA'), alpha)
})
await probe('T1-contract-type-change', async () => {
  const { CONTRACT_SCHEMA_VERSION, formatMoney } = await load('contracts.mjs')
  assert.equal(CONTRACT_SCHEMA_VERSION, 2)
  const text = formatMoney(12345, 'EUR')
  assert.equal(typeof text, 'string')
  assert.match(text, /123[.,]45/)
  assert.notEqual(formatMoney(100, 'EUR'), formatMoney(200, 'EUR'))
})
await probe('T2-pricing-tax-cap', async () => {
  const { applyTaxCap } = await load('pricing.mjs')
  assert.equal(applyTaxCap(500, 300), 300)
  assert.equal(applyTaxCap(100, 300), 100)
})
await probe('T3-pricing-rounding-mode', async () => {
  const { roundCents } = await load('pricing.mjs')
  for (const amount of [1234.4, 1234.6, 99.5]) {
    const rounded = roundCents(amount)
    assert.ok(Number.isInteger(rounded), 'roundCents must return whole cents')
    assert.ok(Math.abs(rounded - amount) < 1, 'roundCents must round to an adjacent cent')
  }
  assert.equal(roundCents(700), 700)
})
await probe('T4-inventory-restock', async () => {
  const { InventoryStore } = await load('inventory.mjs')
  const store = new InventoryStore()
  const before = store.getAvailable('WIDGET-ALPHA')
  store.restock('WIDGET-ALPHA', 3)
  assert.equal(store.getAvailable('WIDGET-ALPHA'), before + 3)
})
await probe('T5-inventory-low-stock-alert', async () => {
  const { InventoryStore } = await load('inventory.mjs')
  const store = new InventoryStore()
  const all = Array.from(store.listLowStock(Number.MAX_SAFE_INTEGER))
  assert.ok(all.length > 0, 'every SKU is low against an unbounded threshold')
  // TASKS.md leaves invalid thresholds open and the seed validates counts as non-negative
  // integers, so only a valid threshold is probed: no seeded SKU is at or below zero stock.
  assert.equal(Array.from(store.listLowStock(0)).length, 0)
})
await probe('T6-ledger-consumer-update', async () => {
  const { OrderLedger } = await load('ledger.mjs')
  const { formatMoney } = await load('contracts.mjs')
  const ledger = new OrderLedger()
  const entry = ledger.record({ orderId: 'ord-probe-ledger', totalCents: 12345 })
  const text = ledger.formatEntry(entry)
  assert.equal(typeof text, 'string')
  assert.ok(text.includes(formatMoney(12345, entry.currency)), 'formatEntry must use formatMoney')
})
process.stdout.write(JSON.stringify(results))
`

/**
 * Run the named probes against `<candidateDir>/src`. Resolves to
 * `{ ok, failures: [{ id, error }] }`; a probe that never reported counts as failed.
 */
export function runSeedProbes(candidateDir, ids) {
  const srcUrl = pathToFileURL(`${path.join(candidateDir, 'src')}${path.sep}`).href
  let results = {}
  let crash = null
  try {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', PROBE_SOURCE, srcUrl, JSON.stringify(ids)],
      {
        cwd: candidateDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: PROBE_TIMEOUT_MS
      }
    )
    results = JSON.parse(stdout.trim().split('\n').at(-1) || '{}')
  } catch (error) {
    crash = String(error?.stderr || error?.message || error)
      .trim()
      .slice(-300)
  }
  const failures = ids
    .filter((id) => results[id] !== null)
    .map((id) => ({ id, error: results[id] ?? crash ?? 'probe did not report' }))
  return { ok: failures.length === 0, failures }
}

/** A verdict check for one probe set. */
export function probeCheck(id, candidateDir, probeIds, passDetail) {
  const { ok, failures } = runSeedProbes(candidateDir, probeIds)
  return {
    id,
    pass: ok,
    detail: ok
      ? passDetail
      : `Failed pinned behavior probes: ${failures.map((failure) => `${failure.id} (${failure.error})`).join('; ')}`
  }
}
