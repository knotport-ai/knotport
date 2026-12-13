#!/usr/bin/env node
// Counts Electron window.api methods in the Tauri desktop shell: served by knotportd through the
// forwarded preload table, implemented by the web preload, stubbed, or left to the fallback proxy.
// Usage: node config/scripts/tauri-parity/preload-coverage.mjs [--namespace] [--json out.json]
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../../..')
const args = process.argv.slice(2)
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null
const dir = mkdtempSync(join(tmpdir(), 'knotport-parity-'))
const methodsOut = join(dir, 'methods.json')
const channelsOut = join(dir, 'channels.json')

function runReport(file, env) {
  execFileSync(
    process.execPath,
    [
      join(ROOT, 'config/scripts/test-runtime/execution-policy/run-vitest.mjs'),
      'run',
      '--config',
      'config/vitest.config.ts',
      file
    ],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...env } }
  )
}

runReport('src/renderer/src/web/tauri-parity/preload-coverage-report.test.ts', {
  KNOTPORT_PARITY_OUT: methodsOut
})
runReport('src/main/knotportd/desktop-host/desktop-host-channels-report.test.ts', {
  KNOTPORT_PARITY_CHANNELS_OUT: channelsOut
})

const { electronCount, rows } = JSON.parse(readFileSync(methodsOut, 'utf8'))
const served = new Set(JSON.parse(readFileSync(channelsOut, 'utf8')).channels)
const STATUSES = ['knotportd', 'implemented', 'stub', 'missing']
const totals = Object.fromEntries(STATUSES.map((status) => [status, 0]))
const byNamespace = new Map()
const servedNamespaces = new Set([...served].map((channel) => channel.split(':')[0]))
const classified = rows.map((row) => {
  const namespace = row.path.split('.')[0]
  // Pushes are not registered channels: a subscription counts once its namespace is forwarded.
  const forwarded = row.forwardable && servedNamespaces.has(namespace)
  const status =
    forwarded &&
    (row.channels.some((channel) => served.has(channel)) ||
      (row.subscription && row.status !== 'implemented'))
      ? 'knotportd'
      : row.status
  const counts =
    byNamespace.get(namespace) ?? Object.fromEntries([['total', 0], ...STATUSES.map((s) => [s, 0])])
  counts.total += 1
  counts[status] += 1
  totals[status] += 1
  byNamespace.set(namespace, counts)
  return { ...row, status }
})
if (jsonOut) {
  writeFileSync(
    jsonOut,
    JSON.stringify(
      { electronCount, servedChannels: [...served], totals, rows: classified },
      null,
      1
    )
  )
}
console.log(
  `Electron methods: ${electronCount}. Tauri: ${totals.knotportd} served by knotportd, ` +
    `${totals.implemented} implemented by the web preload, ${totals.stub} stub, ` +
    `${totals.missing} missing. knotportd serves ${served.size} channels.`
)
if (args.includes('--namespace')) {
  const sorted = [...byNamespace].sort(
    (a, b) => b[1].stub + b[1].missing - (a[1].stub + a[1].missing) || b[1].total - a[1].total
  )
  console.log(
    '| Namespace | Electron methods | Served by knotportd | Implemented in Tauri | Stub | Missing (fallback default) |'
  )
  console.log('| --- | ---: | ---: | ---: | ---: | ---: |')
  for (const [namespace, c] of sorted) {
    console.log(
      `| \`${namespace}\` | ${c.total} | ${c.knotportd} | ${c.implemented} | ${c.stub} | ${c.missing} |`
    )
  }
}
