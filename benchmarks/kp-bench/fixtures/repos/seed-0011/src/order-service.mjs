import { createLineItem } from './contracts.mjs'
import { InventoryStore } from './inventory.mjs'
import { OrderLedger } from './ledger.mjs'
import { quoteLineItems } from './pricing.mjs'

export class OrderService {
  constructor({ inventory = new InventoryStore(), ledger = new OrderLedger() } = {}) {
    this.inventory = inventory
    this.ledger = ledger
  }

  placeOrder(orderId, requests) {
    if (!Array.isArray(requests) || requests.length === 0) {
      throw new Error('Order must contain at least one item')
    }
    const lineItems = requests.map(({ sku, quantity }) =>
      createLineItem(sku, quantity, this.inventory.getUnitCents(sku))
    )
    for (const item of lineItems) {
      if (this.inventory.getAvailable(item.sku) < item.quantity) {
        throw new Error(`Insufficient stock for ${item.sku}`)
      }
    }
    for (const item of lineItems) {
      this.inventory.reserve(item.sku, item.quantity)
    }
    const quote = quoteLineItems(lineItems)
    const ledgerEntry = this.ledger.record({
      orderId,
      totalCents: quote.totalCents,
      currency: quote.currency
    })
    return { orderId, lineItems, quote, ledgerEntry }
  }
}
