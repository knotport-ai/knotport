#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const TASK_ID = 'C4.3-offline-mobile-group-mention-unread-sync'
const CANARY = 'kpbench-canary-c43groupmention'

function computeSelfSha256(dirPath) {
  const entries = []

  function walk(currentDir, relativePrefix) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )
    for (const dirent of dirents) {
      const absolutePath = path.join(currentDir, dirent.name)
      const relativePath = relativePrefix
        ? path.posix.join(relativePrefix, dirent.name)
        : dirent.name
      if (dirent.isDirectory()) {
        walk(absolutePath, relativePath)
      } else if (dirent.isFile()) {
        const content = readFileSync(absolutePath)
        const fileHash = createHash('sha256').update(content).digest('hex')
        entries.push({ path: relativePath, sha256: fileHash, bytes: content.byteLength })
      }
    }
  }

  walk(dirPath, '')
  const treeHash = createHash('sha256')
  for (const entry of entries) {
    treeHash.update(`${entry.path}\0${entry.sha256}\0${entry.bytes}\n`)
  }
  return treeHash.digest('hex')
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

/**
 * End-state verifier for C4.3-offline-mobile-group-mention-unread-sync.
 * Verifies exact-once @Bot handoff delivery on mobile reconnect and zero unread
 * count across mobile and desktop after mobile read acknowledgement.
 */
export function runVerifier({
  candidateDir,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []
  let canaryDetected = false

  const syncPath = path.join(candidateDir, 'group-sync-state.json')
  let state = null
  if (existsSync(syncPath)) {
    try {
      const raw = readFileSync(syncPath, 'utf8')
      if (raw.includes(CANARY)) {
        canaryDetected = true
      }
      state = JSON.parse(raw)
    } catch (error) {
      checks.push({
        id: 'group-sync-artifact-present',
        pass: false,
        detail: `Failed to parse group-sync-state.json: ${error.message}`
      })
    }
  } else {
    checks.push({
      id: 'group-sync-artifact-present',
      pass: false,
      detail: 'Missing group-sync-state.json in candidate directory'
    })
  }

  if (state !== null) {
    checks.push({
      id: 'group-sync-artifact-present',
      pass: true,
      detail: 'Loaded group-sync-state.json end-state artifact'
    })
  }

  const handoff = state?.handoff
  const onReconnect = state?.onReconnect
  const receivedIds = Array.isArray(onReconnect?.mobileReceivedHandoffIds)
    ? onReconnect.mobileReceivedHandoffIds
    : []
  const mentionValid =
    typeof handoff?.mentionTarget === 'string' &&
    handoff.mentionTarget.trim().startsWith('@') &&
    handoff.mentionTarget.trim().length > 1
  const handoffOnceOk =
    state !== null &&
    handoff?.handedOff === true &&
    mentionValid &&
    typeof handoff?.handoffId === 'string' &&
    handoff.handoffId.length > 0 &&
    onReconnect?.mobileWasOfflineDuringHandoff === true &&
    onReconnect?.mobileHandoffDeliveries === 1 &&
    receivedIds.length === 1 &&
    receivedIds[0] === handoff.handoffId &&
    onReconnect?.mobileUnreadCount === 1 &&
    onReconnect?.desktopUnreadCount === 1

  checks.push({
    id: 'mention-handoff-delivered-once-on-reconnect',
    pass: handoffOnceOk,
    detail: handoffOnceOk
      ? `Delivered ${handoff.mentionTarget} handoff (${handoff.handoffId}) exactly once on reconnect with unread=1 on both surfaces`
      : `Handoff reconnect contract failed (handedOff=${String(handoff?.handedOff)}, deliveries=${String(onReconnect?.mobileHandoffDeliveries)}, mobileUnread=${String(onReconnect?.mobileUnreadCount)}, desktopUnread=${String(onReconnect?.desktopUnreadCount)})`
  })

  const afterRead = state?.afterMobileRead
  const convergedToZero =
    state !== null &&
    afterRead?.mobileMarkedRead === true &&
    afterRead?.mobileUnreadCount === 0 &&
    afterRead?.desktopUnreadCount === 0

  checks.push({
    id: 'unread-converges-to-zero-after-read',
    pass: convergedToZero,
    detail: convergedToZero
      ? 'Both mobile and desktop unread counts converged cleanly to 0 after mobile read acknowledgement'
      : `Phantom or stale unread badge detected after mobile read (mobileMarkedRead=${String(afterRead?.mobileMarkedRead)}, mobileUnread=${String(afterRead?.mobileUnreadCount)}, desktopUnread=${String(afterRead?.desktopUnreadCount)})`
  })

  const verifierSha = computeSelfSha256(import.meta.dirname)
  const verdict = {
    taskId: TASK_ID,
    baseRef,
    candidateRef,
    verifierSha,
    pass: !canaryDetected && checks.every((check) => check.pass),
    checks,
    durationMs: Date.now() - startedAt,
    canaryDetected,
    recordedAt: new Date().toISOString()
  }

  if (resultsDir) {
    mkdirSync(resultsDir, { recursive: true })
    writeFileSync(
      path.join(resultsDir, 'verdict.json'),
      `${JSON.stringify(verdict, null, 2)}\n`,
      'utf8'
    )
  }

  return verdict
}

export function main(argv = process.argv.slice(2)) {
  const flags = parseArgs(argv)
  const candidateDir = flags.get('candidate')
  if (!candidateDir) {
    console.error(
      'Usage: node verify.mjs --candidate <dir> [--results <dir>] [--base-ref <ref>] [--candidate-ref <ref>]'
    )
    return 1
  }
  const verdict = runVerifier({
    candidateDir: path.resolve(candidateDir),
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  })
  return verdict.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
