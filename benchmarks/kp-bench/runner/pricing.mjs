// Token pricing for KP-Bench scorecards: the dated price table, its content hash, and USD per
// trial. A model without a published price gets null USD and is flagged, never a borrowed rate.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parse as parseJsonc } from 'jsonc-parser'

export const DEFAULT_PRICE_TABLE_PATH = path.join(import.meta.dirname, 'prices.jsonc')
const RATE_FIELDS = Object.freeze(['input', 'output', 'cachedInput', 'cacheWrite'])

/** SHA-256 of the price table's bytes: any edit to a rate, date, or comment changes it. */
export function computePriceTableSha(rawText) {
  return createHash('sha256').update(rawText).digest('hex')
}

function assertRates(modelId, rates) {
  for (const field of RATE_FIELDS) {
    if (typeof rates?.[field] !== 'number' || !Number.isFinite(rates[field]) || rates[field] < 0) {
      throw new Error(`Price table model "${modelId}" has no valid ${field} rate`)
    }
  }
}

/**
 * Load and parse a JSONC provider price table. The returned object carries priceTableSha, the
 * hash of the exact file bytes, so a scorecard can pin which table priced it.
 */
export function loadPriceTable(priceFilePath = DEFAULT_PRICE_TABLE_PATH) {
  const raw = readFileSync(priceFilePath, 'utf8')
  const errors = []
  const parsed = parseJsonc(raw, errors, { allowTrailingComma: true })
  if (errors.length > 0 || !parsed || typeof parsed !== 'object') {
    throw new Error(`Failed to parse price table at ${priceFilePath}`)
  }
  for (const [modelId, rates] of Object.entries(parsed.models ?? {})) {
    assertRates(modelId, rates)
    if (Object.hasOwn(parsed.unpricedModels ?? {}, modelId)) {
      throw new Error(`Price table lists "${modelId}" as both priced and unpriced`)
    }
  }
  return { ...parsed, priceTableSha: computePriceTableSha(raw) }
}

/** True when the table knows the model but its list price is not published. */
export function isUnpricedModel(modelId, priceTable) {
  return Boolean(modelId && Object.hasOwn(priceTable?.unpricedModels ?? {}, modelId))
}

/**
 * USD cost for a token breakdown, or null when the model has no published price (or no tokens
 * were reported). Null is the honest answer; $0.00 would read as a free run.
 */
export function computeTokenUsd(tokens, modelId, priceTable) {
  if (!tokens || !modelId || !priceTable?.models || !Object.hasOwn(priceTable.models, modelId)) {
    return null
  }
  const rates = priceTable.models[modelId]
  const usd =
    ((tokens.input ?? 0) * rates.input +
      (tokens.output ?? 0) * rates.output +
      (tokens.cachedInput ?? 0) * rates.cachedInput +
      (tokens.cacheWrite ?? 0) * rates.cacheWrite) /
    1_000_000
  return Number(usd.toFixed(6))
}

/**
 * Price one trial: USD from provider usage at list price, or a null USD flagged as unreported
 * when the model is unpriced or unknown to the table. A provider-reported cost is used only
 * when it is a positive number; a reported $0 from a provider that bills nothing to the CLI is
 * not a price.
 */
export function priceTrial({ tokens, modelId, priceTable, reportedUsd = null }) {
  const listUsd = computeTokenUsd(tokens, modelId, priceTable)
  if (listUsd !== null) {
    return { usd: listUsd, unreportedPricing: false }
  }
  const known = Object.hasOwn(priceTable?.models ?? {}, modelId ?? '')
  if (
    !known &&
    typeof reportedUsd === 'number' &&
    Number.isFinite(reportedUsd) &&
    reportedUsd > 0
  ) {
    return { usd: Number(reportedUsd.toFixed(6)), unreportedPricing: false }
  }
  return { usd: null, unreportedPricing: true }
}
