import { assertNonNegativeInteger, DEFAULT_CURRENCY } from './contracts.mjs'

export class OrderLedger {
  #entries = []

  record({ orderId, totalCents, currency = DEFAULT_CURRENCY }) {
    if (typeof orderId !== 'string' || orderId.length === 0) {
      throw new TypeError('orderId must be a non-empty string')
    }
    assertNonNegativeInteger(totalCents, 'totalCents')
    const entry = Object.freeze({
      sequence: this.#entries.length + 1,
      orderId,
      totalCents,
      currency
    })
    this.#entries.push(entry)
    return entry
  }

  list() {
    return [...this.#entries]
  }

  totalRecordedCents() {
    return this.#entries.reduce((sum, entry) => sum + entry.totalCents, 0)
  }
}
