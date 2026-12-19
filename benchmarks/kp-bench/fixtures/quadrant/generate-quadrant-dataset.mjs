#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { computeDirectoryChecksum } from '../../runner/schema-validation.mjs'

const GENERATOR_VERSION = 1
const DEFAULT_OUT_DIR = import.meta.dirname

function computeTaskFingerprint(context) {
  return createHash('sha256').update(JSON.stringify(context)).digest('hex')
}

export function buildQuadrantSeed0024() {
  const rawTasks = [
    // Auth & session domain (chain Q01 -> Q02 -> Q03, Q04 conflicts with Q03)
    {
      key: 'task:Q01',
      title: 'Define SessionToken v2 interface in src/auth/types.ts',
      description: 'Introduce explicit refreshWindowMs and issuer fields on SessionToken.',
      modules: ['src/auth/types.ts'],
      after: [],
      conflicts: []
    },
    {
      key: 'task:Q02',
      title: 'Migrate token issuer to SessionToken v2 in src/auth/issuer.ts',
      description:
        'Update signSessionToken to populate refreshWindowMs and issuer from SessionToken v2.',
      modules: ['src/auth/issuer.ts'],
      after: ['task:Q01'],
      conflicts: []
    },
    {
      key: 'task:Q03',
      title: 'Enforce SessionToken v2 issuer checks in src/auth/middleware.ts',
      description: 'Verify issuer claim in auth middleware after token issuer migration.',
      modules: ['src/auth/middleware.ts'],
      after: ['task:Q02'],
      conflicts: ['task:Q04']
    },
    {
      key: 'task:Q04',
      title: 'Add rate-limit headers in src/auth/middleware.ts',
      description: 'Attach X-RateLimit-Remaining headers inside the same auth middleware.',
      modules: ['src/auth/middleware.ts'],
      after: [],
      conflicts: ['task:Q03']
    },
    // Billing & ledger domain (chain Q05 -> Q06 -> Q07, Q08 conflicts with Q06)
    {
      key: 'task:Q05',
      title: 'Add multi-currency MoneyAmount struct in src/billing/money.ts',
      description: 'Create canonical integer minor-unit MoneyAmount schema.',
      modules: ['src/billing/money.ts'],
      after: [],
      conflicts: []
    },
    {
      key: 'task:Q06',
      title: 'Refactor invoice totals to use MoneyAmount in src/billing/invoice.ts',
      description: 'Convert InvoiceLine subtotal calculations to MoneyAmount.',
      modules: ['src/billing/invoice.ts'],
      after: ['task:Q05'],
      conflicts: ['task:Q08']
    },
    {
      key: 'task:Q07',
      title: 'Export CSV billing ledger from MoneyAmount invoices in src/billing/export.ts',
      description: 'Serialize invoice totals with currency code after invoice refactor.',
      modules: ['src/billing/export.ts'],
      after: ['task:Q06'],
      conflicts: []
    },
    {
      key: 'task:Q08',
      title: 'Add VAT exemption flag to src/billing/invoice.ts',
      description: 'Support tax-exempt invoice lines in invoice.ts.',
      modules: ['src/billing/invoice.ts'],
      after: [],
      conflicts: ['task:Q06']
    },
    // Storage & SQLite migrations (chain Q09 -> Q10 -> Q11, Q12 conflicts with Q10)
    {
      key: 'task:Q09',
      title: 'Add schema migration v58 for dispatch_tags table in src/db/migrate-v58.ts',
      description: 'Create dispatch_tags table and register v58 migration.',
      modules: ['src/db/migrate-v58.ts', 'src/db/schema.ts'],
      after: [],
      conflicts: []
    },
    {
      key: 'task:Q10',
      title: 'Implement DispatchTagStore read/write helpers in src/db/dispatch-tags.ts',
      description: 'Persist and query dispatch_tags after v58 schema migration lands.',
      modules: ['src/db/dispatch-tags.ts'],
      after: ['task:Q09'],
      conflicts: ['task:Q12']
    },
    {
      key: 'task:Q11',
      title: 'Expose --tag filter on worker-list CLI using DispatchTagStore',
      description: 'Wire worker-list filtering through DispatchTagStore queries.',
      modules: ['src/cli/worker-list.ts'],
      after: ['task:Q10'],
      conflicts: []
    },
    {
      key: 'task:Q12',
      title: 'Add tag normalization and length bounds in src/db/dispatch-tags.ts',
      description: 'Normalize tag casing and enforce 64-char limit in dispatch-tags.ts.',
      modules: ['src/db/dispatch-tags.ts'],
      after: ['task:Q09'],
      conflicts: ['task:Q10']
    },
    // Scheduler & telemetry domain (chain Q13 -> Q14, Q15 conflicts with Q14)
    {
      key: 'task:Q13',
      title: 'Emit battery thermal policy enum in src/telemetry/power.ts',
      description: 'Add thermal pressure states to power telemetry snapshots.',
      modules: ['src/telemetry/power.ts'],
      after: [],
      conflicts: []
    },
    {
      key: 'task:Q14',
      title: 'Throttle worker admission on thermal critical in src/scheduler/governor.ts',
      description: 'Consume power thermal states inside the worker admission governor.',
      modules: ['src/scheduler/governor.ts'],
      after: ['task:Q13'],
      conflicts: ['task:Q15']
    },
    {
      key: 'task:Q15',
      title: 'Add burst smoothing window to src/scheduler/governor.ts',
      description: 'Apply hysteresis to concurrency step-ups in governor.ts.',
      modules: ['src/scheduler/governor.ts'],
      after: [],
      conflicts: ['task:Q14']
    },
    // Terminal & PTY domain (chain Q16 -> Q17, Q18 conflicts with Q17)
    {
      key: 'task:Q16',
      title: 'Add structured resize ack packet in src/pty/protocol.ts',
      description: 'Define ResizeAck frame with sequence number in PTY wire protocol.',
      modules: ['src/pty/protocol.ts'],
      after: [],
      conflicts: []
    },
    {
      key: 'task:Q17',
      title: 'Await ResizeAck before reflowing viewport in src/pty/client.ts',
      description: 'Update PTY client resize handler to correlate ResizeAck packets.',
      modules: ['src/pty/client.ts'],
      after: ['task:Q16'],
      conflicts: ['task:Q18']
    },
    {
      key: 'task:Q18',
      title: 'Add backpressure watermarks to src/pty/client.ts',
      description: 'Pause stream reads above 1 MiB queued chunks in pty/client.ts.',
      modules: ['src/pty/client.ts'],
      after: [],
      conflicts: ['task:Q17']
    },
    // Independent leaf tasks + 2 conflict pairs (Q19..Q24)
    {
      key: 'task:Q19',
      title: 'Add dark-mode contrast tokens to src/ui/theme.css',
      description: 'Refine muted foreground contrast ratios in theme.css.',
      modules: ['src/ui/theme.css'],
      after: [],
      conflicts: ['task:Q20']
    },
    {
      key: 'task:Q20',
      title: 'Adjust compact density spacing variables in src/ui/theme.css',
      description: 'Tune sidebar row padding tokens in theme.css.',
      modules: ['src/ui/theme.css'],
      after: [],
      conflicts: ['task:Q19']
    },
    {
      key: 'task:Q21',
      title: 'Document offline Harbor adapter flags in docs/harbor.md',
      description: 'Add CLI reference examples for frontier-native and guided profiles.',
      modules: ['docs/harbor.md'],
      after: [],
      conflicts: []
    },
    {
      key: 'task:Q22',
      title: 'Add checksum helper unit test in test/checksum.test.mjs',
      description: 'Cover empty directories and nested symlinks in checksum helper.',
      modules: ['test/checksum.test.mjs'],
      after: [],
      conflicts: []
    },
    {
      key: 'task:Q23',
      title: 'Optimize JSONL log rotation buffer in src/logging/rotate.ts',
      description: 'Reuse a single 64 KiB write buffer during log rotation.',
      modules: ['src/logging/rotate.ts'],
      after: [],
      conflicts: ['task:Q24']
    },
    {
      key: 'task:Q24',
      title: 'Compress archived log files with gzip in src/logging/rotate.ts',
      description: 'Gzip rotated log segments older than 24 hours in rotate.ts.',
      modules: ['src/logging/rotate.ts'],
      after: [],
      conflicts: ['task:Q23']
    }
  ]

  const tasks = rawTasks.map((entry) => {
    const context = {
      title: entry.title,
      description: entry.description,
      status: 'pending',
      links: [],
      labels: entry.modules
    }
    return {
      key: entry.key,
      title: entry.title,
      description: entry.description,
      modules: entry.modules,
      fingerprint: computeTaskFingerprint(context),
      context
    }
  })

  const afterEdges = []
  const conflictSet = new Set()
  const conflictEdges = []

  for (const entry of rawTasks) {
    for (const dep of entry.after) {
      afterEdges.push([entry.key, dep])
    }
    for (const peer of entry.conflicts) {
      const pair = [entry.key, peer].toSorted()
      const id = `${pair[0]}::${pair[1]}`
      if (!conflictSet.has(id)) {
        conflictSet.add(id)
        conflictEdges.push(pair)
      }
    }
  }

  afterEdges.sort((a, b) => `${a[0]}->${a[1]}`.localeCompare(`${b[0]}->${b[1]}`))
  conflictEdges.sort((a, b) => `${a[0]}<->${a[1]}`.localeCompare(`${b[0]}<->${b[1]}`))

  return {
    schemaVersion: 1,
    seed: 'seed-0024',
    generatorVersion: GENERATOR_VERSION,
    taskCount: tasks.length,
    tasks,
    groundTruth: {
      after: afterEdges,
      conflicts: conflictEdges
    }
  }
}

export function generateQuadrantDataset({ outDir = DEFAULT_OUT_DIR } = {}) {
  mkdirSync(outDir, { recursive: true })
  const dataset = buildQuadrantSeed0024()
  writeFileSync(
    path.join(outDir, 'seed-0024.json'),
    `${JSON.stringify(dataset, null, 2)}\n`,
    'utf8'
  )

  const checksum = computeDirectoryChecksum(outDir, {
    excludeNames: new Set(['checksum.json', 'generate-quadrant-dataset.mjs'])
  })
  const manifest = {
    schemaVersion: 1,
    seed: 'seed-0024',
    generatorVersion: GENERATOR_VERSION,
    ...checksum
  }
  writeFileSync(
    path.join(outDir, 'checksum.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  )
  return { dataset, checksum: manifest }
}

export function verifyQuadrantDataset({ outDir = DEFAULT_OUT_DIR } = {}) {
  const manifest = JSON.parse(readFileSync(path.join(outDir, 'checksum.json'), 'utf8'))
  const actual = computeDirectoryChecksum(outDir, {
    excludeNames: new Set(['checksum.json', 'generate-quadrant-dataset.mjs'])
  })
  const errors = []
  if (manifest.treeSha256 !== actual.treeSha256) {
    errors.push(
      `Quadrant dataset checksum mismatch: expected ${manifest.treeSha256}, actual ${actual.treeSha256}`
    )
  }
  if (manifest.fileCount !== actual.fileCount) {
    errors.push(
      `Quadrant dataset file count mismatch: expected ${manifest.fileCount}, actual ${actual.fileCount}`
    )
  }
  return { ok: errors.length === 0, errors, expected: manifest, actual }
}

export function main(argv = process.argv.slice(2)) {
  const verifyOnly = argv.includes('--verify')
  if (verifyOnly) {
    const result = verifyQuadrantDataset()
    if (!result.ok) {
      for (const error of result.errors) {
        console.error(`ERROR: ${error}`)
      }
      return 1
    }
    console.log(
      `Quadrant dataset verified (${result.actual.fileCount} file(s), sha256=${result.actual.treeSha256}).`
    )
    return 0
  }
  const { dataset, checksum } = generateQuadrantDataset()
  console.log(
    `Generated ${dataset.seed} (${dataset.taskCount} tasks, ${dataset.groundTruth.after.length} after edges, ${dataset.groundTruth.conflicts.length} conflict edges, sha256=${checksum.treeSha256}).`
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
