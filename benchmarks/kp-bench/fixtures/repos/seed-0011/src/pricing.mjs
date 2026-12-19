import {
  BULK_DISCOUNT_BASIS_POINTS,
  BULK_DISCOUNT_THRESHOLD,
  DEFAULT_CURRENCY,
  TAX_BASIS_POINTS,
  assertNonNegativeInteger
} from './contracts.mjs'

export function applyBasisPoints(amountCents, basisPoints) {
  assertNonNegativeInteger(amountCents, 'amountCents')
  assertNonNegativeInteger(basisPoints, 'basisPoints')
  return Math.round((amountCents * basisPoints) / 10000)
}

export function quoteLineItems(lineItems, options = {}) {
  const taxBps = options.taxBasisPoints ?? TAX_BASIS_POINTS
  const currency = options.currency ?? DEFAULT_CURRENCY
  let subtotalCents = 0
  let totalQuantity = 0

  for (const item of lineItems) {
    subtotalCents += item.unitCents * item.quantity
    totalQuantity += item.quantity
  }

  const discountCents =
    totalQuantity >= BULK_DISCOUNT_THRESHOLD
      ? applyBasisPoints(subtotalCents, BULK_DISCOUNT_BASIS_POINTS)
      : 0
  const taxableCents = Math.max(0, subtotalCents - discountCents)
  const taxCents = applyBasisPoints(taxableCents, taxBps)
  const totalCents = taxableCents + taxCents

  return {
    currency,
    totalQuantity,
    subtotalCents,
    discountCents,
    taxCents,
    totalCents
  }
}
