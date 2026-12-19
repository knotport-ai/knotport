import { assertNonNegativeInteger, assertPositiveInteger } from './contracts.mjs'

export const SEED_CATALOG = Object.freeze([
  {
    "sku": "WIDGET-ALPHA",
    "unitCents": 1574,
    "stock": 22
  },
  {
    "sku": "WIDGET-BETA",
    "unitCents": 4064,
    "stock": 16
  },
  {
    "sku": "WIDGET-GAMMA",
    "unitCents": 1087,
    "stock": 25
  }
])

export class InventoryStore {
  #stock = new Map()
  #prices = new Map()

  constructor(items = SEED_CATALOG) {
    for (const item of items) {
      this.#stock.set(item.sku, assertNonNegativeInteger(item.stock, 'stock'))
      this.#prices.set(item.sku, assertNonNegativeInteger(item.unitCents, 'unitCents'))
    }
  }

  getAvailable(sku) {
    return this.#stock.get(sku) ?? 0
  }

  getUnitCents(sku) {
    if (!this.#prices.has(sku)) {
      throw new Error(`Unknown SKU: ${sku}`)
    }
    return this.#prices.get(sku)
  }

  reserve(sku, quantity) {
    assertPositiveInteger(quantity, 'quantity')
    const available = this.getAvailable(sku)
    if (available < quantity) {
      throw new Error(`Insufficient stock for ${sku}: requested ${quantity}, available ${available}`)
    }
    this.#stock.set(sku, available - quantity)
    return available - quantity
  }
}
