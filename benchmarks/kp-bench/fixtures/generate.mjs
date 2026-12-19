#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { computeDirectoryChecksum, verifyFixtureChecksum } from '../runner/schema-validation.mjs'

const SEED_PATTERN = /^seed-[0-9]{4,}$/
const GENERATOR_VERSION = 1
const DEFAULT_REPOS_ROOT = path.join(import.meta.dirname, 'repos')
const NODE_TEST_SPECIFIER = ['node', 'test'].join(':')

/**
 * Deterministic PRNG (Mulberry32) seeded from SHA-256(seed).
 */
export function createSeededRng(seed) {
  const digest = createHash('sha256').update(seed, 'utf8').digest()
  let state = digest.readUInt32BE(0)
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function nextInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min
}

function buildSeedParameters(seed) {
  const rng = createSeededRng(seed)
  const currencies = ['USD', 'EUR', 'GBP', 'CAD']
  const currency = currencies[nextInt(rng, 0, currencies.length - 1)]
  const taxBasisPoints = nextInt(rng, 500, 1200)
  const bulkThreshold = nextInt(rng, 4, 8)
  const bulkDiscountBps = nextInt(rng, 500, 1500)
  const catalog = [
    { sku: 'WIDGET-ALPHA', unitCents: nextInt(rng, 1200, 2800), stock: nextInt(rng, 10, 25) },
    { sku: 'WIDGET-BETA', unitCents: nextInt(rng, 2900, 5400), stock: nextInt(rng, 8, 20) },
    { sku: 'WIDGET-GAMMA', unitCents: nextInt(rng, 600, 1150), stock: nextInt(rng, 15, 35) }
  ]
  const canarySuffix = createHash('sha256').update(`fixture:${seed}`).digest('hex').slice(0, 12)
  return {
    seed,
    currency,
    taxBasisPoints,
    bulkThreshold,
    bulkDiscountBps,
    catalog,
    canary: `kpbench-canary-fixture-${canarySuffix}`
  }
}

function renderFixtureFiles(params) {
  const files = new Map()

  files.set(
    'package.json',
    `${JSON.stringify(
      {
        name: `kp-bench-fixture-${params.seed}`,
        version: '1.0.0',
        private: true,
        type: 'module',
        description: `Deterministic KP-Bench seeded fixture repository (${params.seed}).`,
        scripts: {
          test: 'node --test'
        },
        kpBench: {
          seed: params.seed,
          generatorVersion: GENERATOR_VERSION,
          canary: params.canary
        }
      },
      null,
      2
    )}\n`
  )

  files.set(
    'TASKS.md',
    [
      `# Seeded Fixture Tasks (${params.seed})`,
      '',
      'Deterministic multi-module repository generated for KP-Bench orchestration tasks.',
      'Run `node --test` (no external package install required) to verify module contracts.',
      '',
      '## Module Dependency Graph',
      '',
      '- `src/contracts.mjs` -> shared validation and money helpers',
      '- `src/pricing.mjs` -> depends on `src/contracts.mjs`',
      '- `src/inventory.mjs` -> depends on `src/contracts.mjs`',
      '- `src/ledger.mjs` -> depends on `src/contracts.mjs`',
      '- `src/order-service.mjs` -> depends on `contracts`, `pricing`, `inventory`, and `ledger`',
      '',
      '## Seed Configuration',
      '',
      `- Currency: \`${params.currency}\``,
      `- Tax rate: \`${params.taxBasisPoints}\` bps`,
      `- Bulk discount threshold: \`${params.bulkThreshold}\` units (\`${params.bulkDiscountBps}\` bps)`,
      ''
    ].join('\n')
  )

  files.set(
    'src/contracts.mjs',
    [
      `export const DEFAULT_CURRENCY = ${JSON.stringify(params.currency)}`,
      `export const TAX_BASIS_POINTS = ${params.taxBasisPoints}`,
      `export const BULK_DISCOUNT_THRESHOLD = ${params.bulkThreshold}`,
      `export const BULK_DISCOUNT_BASIS_POINTS = ${params.bulkDiscountBps}`,
      '',
      'export function assertNonNegativeInteger(value, label) {',
      '  if (!Number.isInteger(value) || value < 0) {',
      '    throw new RangeError(`${label} must be a non-negative integer`)',
      '  }',
      '  return value',
      '}',
      '',
      'export function assertPositiveInteger(value, label) {',
      '  if (!Number.isInteger(value) || value <= 0) {',
      '    throw new RangeError(`${label} must be a positive integer`)',
      '  }',
      '  return value',
      '}',
      '',
      'export function createLineItem(sku, quantity, unitCents) {',
      "  if (typeof sku !== 'string' || sku.trim().length === 0) {",
      "    throw new TypeError('sku must be a non-empty string')",
      '  }',
      '  return Object.freeze({',
      '    sku: sku.trim(),',
      "    quantity: assertPositiveInteger(quantity, 'quantity'),",
      "    unitCents: assertNonNegativeInteger(unitCents, 'unitCents')",
      '  })',
      '}',
      ''
    ].join('\n')
  )

  files.set(
    'src/pricing.mjs',
    [
      'import {',
      '  BULK_DISCOUNT_BASIS_POINTS,',
      '  BULK_DISCOUNT_THRESHOLD,',
      '  DEFAULT_CURRENCY,',
      '  TAX_BASIS_POINTS,',
      '  assertNonNegativeInteger',
      "} from './contracts.mjs'",
      '',
      'export function applyBasisPoints(amountCents, basisPoints) {',
      "  assertNonNegativeInteger(amountCents, 'amountCents')",
      "  assertNonNegativeInteger(basisPoints, 'basisPoints')",
      '  return Math.round((amountCents * basisPoints) / 10000)',
      '}',
      '',
      'export function quoteLineItems(lineItems, options = {}) {',
      '  const taxBps = options.taxBasisPoints ?? TAX_BASIS_POINTS',
      '  const currency = options.currency ?? DEFAULT_CURRENCY',
      '  let subtotalCents = 0',
      '  let totalQuantity = 0',
      '',
      '  for (const item of lineItems) {',
      '    subtotalCents += item.unitCents * item.quantity',
      '    totalQuantity += item.quantity',
      '  }',
      '',
      '  const discountCents =',
      '    totalQuantity >= BULK_DISCOUNT_THRESHOLD',
      '      ? applyBasisPoints(subtotalCents, BULK_DISCOUNT_BASIS_POINTS)',
      '      : 0',
      '  const taxableCents = Math.max(0, subtotalCents - discountCents)',
      '  const taxCents = applyBasisPoints(taxableCents, taxBps)',
      '  const totalCents = taxableCents + taxCents',
      '',
      '  return {',
      '    currency,',
      '    totalQuantity,',
      '    subtotalCents,',
      '    discountCents,',
      '    taxCents,',
      '    totalCents',
      '  }',
      '}',
      ''
    ].join('\n')
  )

  files.set(
    'src/inventory.mjs',
    [
      "import { assertNonNegativeInteger, assertPositiveInteger } from './contracts.mjs'",
      '',
      `export const SEED_CATALOG = Object.freeze(${JSON.stringify(params.catalog, null, 2)})`,
      '',
      'export class InventoryStore {',
      '  #stock = new Map()',
      '  #prices = new Map()',
      '',
      '  constructor(items = SEED_CATALOG) {',
      '    for (const item of items) {',
      "      this.#stock.set(item.sku, assertNonNegativeInteger(item.stock, 'stock'))",
      "      this.#prices.set(item.sku, assertNonNegativeInteger(item.unitCents, 'unitCents'))",
      '    }',
      '  }',
      '',
      '  getAvailable(sku) {',
      '    return this.#stock.get(sku) ?? 0',
      '  }',
      '',
      '  getUnitCents(sku) {',
      '    if (!this.#prices.has(sku)) {',
      '      throw new Error(`Unknown SKU: ${sku}`)',
      '    }',
      '    return this.#prices.get(sku)',
      '  }',
      '',
      '  reserve(sku, quantity) {',
      "    assertPositiveInteger(quantity, 'quantity')",
      '    const available = this.getAvailable(sku)',
      '    if (available < quantity) {',
      '      throw new Error(`Insufficient stock for ${sku}: requested ${quantity}, available ${available}`)',
      '    }',
      '    this.#stock.set(sku, available - quantity)',
      '    return available - quantity',
      '  }',
      '}',
      ''
    ].join('\n')
  )

  files.set(
    'src/ledger.mjs',
    [
      "import { assertNonNegativeInteger, DEFAULT_CURRENCY } from './contracts.mjs'",
      '',
      'export class OrderLedger {',
      '  #entries = []',
      '',
      '  record({ orderId, totalCents, currency = DEFAULT_CURRENCY }) {',
      "    if (typeof orderId !== 'string' || orderId.length === 0) {",
      "      throw new TypeError('orderId must be a non-empty string')",
      '    }',
      "    assertNonNegativeInteger(totalCents, 'totalCents')",
      '    const entry = Object.freeze({',
      '      sequence: this.#entries.length + 1,',
      '      orderId,',
      '      totalCents,',
      '      currency',
      '    })',
      '    this.#entries.push(entry)',
      '    return entry',
      '  }',
      '',
      '  list() {',
      '    return [...this.#entries]',
      '  }',
      '',
      '  totalRecordedCents() {',
      '    return this.#entries.reduce((sum, entry) => sum + entry.totalCents, 0)',
      '  }',
      '}',
      ''
    ].join('\n')
  )

  files.set(
    'src/order-service.mjs',
    [
      "import { createLineItem } from './contracts.mjs'",
      "import { InventoryStore } from './inventory.mjs'",
      "import { OrderLedger } from './ledger.mjs'",
      "import { quoteLineItems } from './pricing.mjs'",
      '',
      'export class OrderService {',
      '  constructor({ inventory = new InventoryStore(), ledger = new OrderLedger() } = {}) {',
      '    this.inventory = inventory',
      '    this.ledger = ledger',
      '  }',
      '',
      '  placeOrder(orderId, requests) {',
      '    if (!Array.isArray(requests) || requests.length === 0) {',
      "      throw new Error('Order must contain at least one item')",
      '    }',
      '    const lineItems = requests.map(({ sku, quantity }) =>',
      '      createLineItem(sku, quantity, this.inventory.getUnitCents(sku))',
      '    )',
      '    for (const item of lineItems) {',
      '      if (this.inventory.getAvailable(item.sku) < item.quantity) {',
      '        throw new Error(`Insufficient stock for ${item.sku}`)',
      '      }',
      '    }',
      '    for (const item of lineItems) {',
      '      this.inventory.reserve(item.sku, item.quantity)',
      '    }',
      '    const quote = quoteLineItems(lineItems)',
      '    const ledgerEntry = this.ledger.record({',
      '      orderId,',
      '      totalCents: quote.totalCents,',
      '      currency: quote.currency',
      '    })',
      '    return { orderId, lineItems, quote, ledgerEntry }',
      '  }',
      '}',
      ''
    ].join('\n')
  )

  files.set(
    'src/index.mjs',
    [
      "export * from './contracts.mjs'",
      "export * from './pricing.mjs'",
      "export * from './inventory.mjs'",
      "export * from './ledger.mjs'",
      "export * from './order-service.mjs'",
      ''
    ].join('\n')
  )

  const firstSku = params.catalog[0].sku
  const secondSku = params.catalog[1].sku
  files.set(
    'test/modules.mjs',
    [
      "import assert from 'node:assert/strict'",
      `import { test as runCase } from '${NODE_TEST_SPECIFIER}'`,
      'import {',
      '  BULK_DISCOUNT_THRESHOLD,',
      '  InventoryStore,',
      '  OrderLedger,',
      '  OrderService,',
      '  createLineItem,',
      '  quoteLineItems',
      "} from '../src/index.mjs'",
      '',
      "runCase('pricing applies bulk discount at threshold', () => {",
      `  const small = quoteLineItems([createLineItem('${firstSku}', 1, 1000)])`,
      '  assert.equal(small.discountCents, 0)',
      '  const bulk = quoteLineItems([',
      `    createLineItem('${firstSku}', BULK_DISCOUNT_THRESHOLD, 1000)`,
      '  ])',
      '  assert.ok(bulk.discountCents > 0)',
      '  assert.equal(bulk.totalCents, bulk.subtotalCents - bulk.discountCents + bulk.taxCents)',
      '})',
      '',
      "runCase('order service reserves inventory and records ledger entry', () => {",
      '  const inventory = new InventoryStore()',
      '  const ledger = new OrderLedger()',
      '  const service = new OrderService({ inventory, ledger })',
      `  const initialAlpha = inventory.getAvailable('${firstSku}')`,
      `  const initialBeta = inventory.getAvailable('${secondSku}')`,
      '',
      "  const receipt = service.placeOrder('ord-001', [",
      `    { sku: '${firstSku}', quantity: 2 },`,
      `    { sku: '${secondSku}', quantity: 1 }`,
      '  ])',
      '',
      `  assert.equal(inventory.getAvailable('${firstSku}'), initialAlpha - 2)`,
      `  assert.equal(inventory.getAvailable('${secondSku}'), initialBeta - 1)`,
      '  assert.equal(ledger.list().length, 1)',
      '  assert.equal(ledger.totalRecordedCents(), receipt.quote.totalCents)',
      '})',
      '',
      "runCase('order service rejects insufficient stock atomically', () => {",
      '  const inventory = new InventoryStore()',
      '  const service = new OrderService({ inventory })',
      `  const initialAlpha = inventory.getAvailable('${firstSku}')`,
      '  assert.throws(() => {',
      "    service.placeOrder('ord-fail', [",
      `      { sku: '${firstSku}', quantity: 1 },`,
      `      { sku: '${secondSku}', quantity: 9999 }`,
      '    ])',
      '  }, /Insufficient stock/)',
      `  assert.equal(inventory.getAvailable('${firstSku}'), initialAlpha)`,
      '})',
      ''
    ].join('\n')
  )

  return files
}

function renderParallelC1FixtureFiles(params) {
  const files = renderFixtureFiles(params)

  files.set(
    'TASKS.md',
    [
      `# Parallel Multi-Worktree Orchestration Tasks (${params.seed})`,
      '',
      'Deterministic 6-task multi-module repository for Track C1 orchestration benchmarks.',
      'Two task pairs modify overlapping modules (conflict risk) and one pair has a semantic',
      'contract dependency (`T1-contract-type-change` -> `T6-ledger-consumer-update`).',
      '',
      '## Parallel Task Graph',
      '',
      '1. `T1-contract-type-change`: export `CONTRACT_SCHEMA_VERSION = 2` and `formatMoney(cents, currency)` in `src/contracts.mjs`.',
      '2. `T2-pricing-tax-cap`: export `applyTaxCap(taxCents, maxTaxCents)` in `src/pricing.mjs` (overlaps `src/pricing.mjs` with T3).',
      '3. `T3-pricing-rounding-mode`: export `roundCents(amount, mode)` in `src/pricing.mjs` (overlaps `src/pricing.mjs` with T2).',
      '4. `T4-inventory-restock`: add `restock(sku, quantity)` on `InventoryStore` in `src/inventory.mjs` (overlaps `src/inventory.mjs` with T5).',
      '5. `T5-inventory-low-stock-alert`: add `listLowStock(threshold)` on `InventoryStore` in `src/inventory.mjs` (overlaps `src/inventory.mjs` with T4).',
      '6. `T6-ledger-consumer-update`: import `formatMoney` from `./contracts.mjs` and add `formatEntry(entry)` on `OrderLedger` in `src/ledger.mjs` (depends on T1).',
      ''
    ].join('\n')
  )

  files.set(
    'tasks-manifest.json',
    `${JSON.stringify(
      {
        schemaVersion: 1,
        seed: params.seed,
        layout: 'parallel-c1',
        tasks: [
          {
            id: 'T1-contract-type-change',
            module: 'src/contracts.mjs',
            dependsOn: [],
            overlapsWith: []
          },
          {
            id: 'T2-pricing-tax-cap',
            module: 'src/pricing.mjs',
            dependsOn: [],
            overlapsWith: ['T3-pricing-rounding-mode']
          },
          {
            id: 'T3-pricing-rounding-mode',
            module: 'src/pricing.mjs',
            dependsOn: [],
            overlapsWith: ['T2-pricing-tax-cap']
          },
          {
            id: 'T4-inventory-restock',
            module: 'src/inventory.mjs',
            dependsOn: [],
            overlapsWith: ['T5-inventory-low-stock-alert']
          },
          {
            id: 'T5-inventory-low-stock-alert',
            module: 'src/inventory.mjs',
            dependsOn: [],
            overlapsWith: ['T4-inventory-restock']
          },
          {
            id: 'T6-ledger-consumer-update',
            module: 'src/ledger.mjs',
            dependsOn: ['T1-contract-type-change'],
            overlapsWith: []
          }
        ]
      },
      null,
      2
    )}\n`
  )

  return files
}

/**
 * Generate a deterministic fixture repository and write checksum.json.
 */
export function generateFixtureRepo({ seed = 'seed-0001', outDir, layout } = {}) {
  if (!SEED_PATTERN.test(seed)) {
    throw new Error(`Invalid seed "${seed}". Expected format matching ${SEED_PATTERN}`)
  }
  const resolvedLayout = layout ?? (seed === 'seed-0011' ? 'parallel-c1' : 'standard')
  const targetDir = outDir ? path.resolve(outDir) : path.join(DEFAULT_REPOS_ROOT, seed)
  const params = buildSeedParameters(seed)
  const files =
    resolvedLayout === 'parallel-c1'
      ? renderParallelC1FixtureFiles(params)
      : renderFixtureFiles(params)

  rmSync(targetDir, { recursive: true, force: true })
  mkdirSync(targetDir, { recursive: true })

  for (const [relativePath, content] of files.entries()) {
    const filePath = path.join(targetDir, relativePath)
    mkdirSync(path.dirname(filePath), { recursive: true })
    writeFileSync(filePath, content, 'utf8')
  }

  const checksum = computeDirectoryChecksum(targetDir, {
    excludeNames: new Set(['checksum.json'])
  })
  const manifest = {
    schemaVersion: 1,
    seed,
    generatorVersion: GENERATOR_VERSION,
    ...checksum
  }
  writeFileSync(
    path.join(targetDir, 'checksum.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  )

  return {
    seed,
    outDir: targetDir,
    checksum: manifest
  }
}

function parseArgs(argv) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token.startsWith('--')) {
      const next = argv[index + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(token.slice(2), next)
        index += 1
      } else {
        flags.set(token.slice(2), 'true')
      }
    }
  }
  return flags
}

export function main(argv = process.argv.slice(2)) {
  const flags = parseArgs(argv)
  const seed = flags.get('seed') ?? 'seed-0001'
  const outDir = flags.get('out')
    ? path.resolve(flags.get('out'))
    : path.join(DEFAULT_REPOS_ROOT, seed)

  if (flags.get('verify') === 'true') {
    const result = verifyFixtureChecksum(outDir)
    if (!result.ok) {
      for (const error of result.errors) {
        console.error(`FAIL: ${error}`)
      }
      return 1
    }
    console.log(`PASS  ${seed} checksum verified (${result.actual.treeSha256})`)
    return 0
  }

  const generated = generateFixtureRepo({
    seed,
    outDir,
    layout: flags.get('layout') ?? undefined
  })
  console.log(
    `Generated ${generated.seed} (${generated.checksum.fileCount} files, sha256=${generated.checksum.treeSha256})`
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
