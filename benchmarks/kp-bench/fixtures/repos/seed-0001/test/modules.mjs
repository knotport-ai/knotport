import assert from 'node:assert/strict'
import { test as runCase } from 'node:test'
import {
  BULK_DISCOUNT_THRESHOLD,
  InventoryStore,
  OrderLedger,
  OrderService,
  createLineItem,
  quoteLineItems
} from '../src/index.mjs'

runCase('pricing applies bulk discount at threshold', () => {
  const small = quoteLineItems([createLineItem('WIDGET-ALPHA', 1, 1000)])
  assert.equal(small.discountCents, 0)
  const bulk = quoteLineItems([
    createLineItem('WIDGET-ALPHA', BULK_DISCOUNT_THRESHOLD, 1000)
  ])
  assert.ok(bulk.discountCents > 0)
  assert.equal(bulk.totalCents, bulk.subtotalCents - bulk.discountCents + bulk.taxCents)
})

runCase('order service reserves inventory and records ledger entry', () => {
  const inventory = new InventoryStore()
  const ledger = new OrderLedger()
  const service = new OrderService({ inventory, ledger })
  const initialAlpha = inventory.getAvailable('WIDGET-ALPHA')
  const initialBeta = inventory.getAvailable('WIDGET-BETA')

  const receipt = service.placeOrder('ord-001', [
    { sku: 'WIDGET-ALPHA', quantity: 2 },
    { sku: 'WIDGET-BETA', quantity: 1 }
  ])

  assert.equal(inventory.getAvailable('WIDGET-ALPHA'), initialAlpha - 2)
  assert.equal(inventory.getAvailable('WIDGET-BETA'), initialBeta - 1)
  assert.equal(ledger.list().length, 1)
  assert.equal(ledger.totalRecordedCents(), receipt.quote.totalCents)
})

runCase('order service rejects insufficient stock atomically', () => {
  const inventory = new InventoryStore()
  const service = new OrderService({ inventory })
  const initialAlpha = inventory.getAvailable('WIDGET-ALPHA')
  assert.throws(() => {
    service.placeOrder('ord-fail', [
      { sku: 'WIDGET-ALPHA', quantity: 1 },
      { sku: 'WIDGET-BETA', quantity: 9999 }
    ])
  }, /Insufficient stock/)
  assert.equal(inventory.getAvailable('WIDGET-ALPHA'), initialAlpha)
})
