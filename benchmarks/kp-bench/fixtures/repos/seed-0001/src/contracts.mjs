export const DEFAULT_CURRENCY = "CAD"
export const TAX_BASIS_POINTS = 1195
export const BULK_DISCOUNT_THRESHOLD = 5
export const BULK_DISCOUNT_BASIS_POINTS = 1168

export function assertNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer`)
  }
  return value
}

export function assertPositiveInteger(value, label) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive integer`)
  }
  return value
}

export function createLineItem(sku, quantity, unitCents) {
  if (typeof sku !== 'string' || sku.trim().length === 0) {
    throw new TypeError('sku must be a non-empty string')
  }
  return Object.freeze({
    sku: sku.trim(),
    quantity: assertPositiveInteger(quantity, 'quantity'),
    unitCents: assertNonNegativeInteger(unitCents, 'unitCents')
  })
}
