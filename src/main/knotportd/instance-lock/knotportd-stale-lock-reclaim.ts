// Shared-home locks need explicit operator confirmation: local silence cannot prove a remote holder exited.
import { statSync } from 'node:fs'

import { hostname } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  acquireKnotportdInstanceLock,
  KNOTPORTD_LOCK_FILE_NAME,
  type KnotportdInstanceLockHooks
} from './knotportd-instance-lock'
import {
  parseKnotportdInstanceLockRecord,
  type KnotportdLockRecord
} from './knotportd-instance-lock-record'
import { readBoundedLockFile } from './knotportd-instance-lock-reclaim'
import { knotportdLockHolderLocality } from './knotportd-lock-holder-locality'
import {
  KNOTPORTD_LOCK_FRESH_MS,
  knotportdLockPeer,
  knotportdLockSelf
} from './knotportd-lock-clone-machine'
import { knotportdDataRootIsOnLocalDisk } from './knotportd-data-root-locality'
import { readKnotportdProcessIncarnation } from './knotportd-process-start-time'
import { hasErrorCode } from '../../daemon/endpoint/identity/daemon-process-inspection'
import { resolveUserDataPath } from '../host-runtime/knotportd-app-paths'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'

import {
  KNOTPORTD_RECLAIM_STALE_LOCK_FLAG,
  KNOTPORTD_STALE_LOCK_DATA_ROOT_FLAG,
  KNOTPORTD_STALE_LOCK_EXPECT_NONCE_FLAG,
  KNOTPORTD_STALE_LOCK_RECLAIM_EXIT_CODES,
  type KnotportdReclaimHintRuntime,
  type KnotportdStaleLockEvidence,
  type KnotportdStaleLockReclaimStatus
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stale-lock-reclaim'
import { holderEndpoints, probeKnotportdEndpoint } from './knotportd-endpoint-probe'

/** Silent requires OS-confirmed absence of a listener; errors leave ownership unknown. */
export type KnotportdEndpointProbe = 'answers' | 'silent' | 'unknown'

export type KnotportdStaleLockReclaimHooks = {
  now?: () => number
  hostname?: () => string
  bootId?: () => string | null
  bootStartedAtMs?: () => number | null
  machineIdentity?: () => string | null
  dataRootIsOnLocalDisk?: (dataRoot: string) => boolean
  probeEndpoint?: (endpoint: string) => Promise<KnotportdEndpointProbe>
  lockHooks?: KnotportdInstanceLockHooks
}

export type KnotportdStaleLockReclaimResult = {
  status: KnotportdStaleLockReclaimStatus
  exitCode: number
  lockPath: string
  message: string
  evidence?: KnotportdStaleLockEvidence
}

export async function reclaimStaleKnotportdInstanceLock(
  dataRoot: string,
  options: {
    yes: boolean
    expectNonce?: string
    hintRuntime: KnotportdReclaimHintRuntime | null
  },
  hooks: KnotportdStaleLockReclaimHooks = {}
): Promise<KnotportdStaleLockReclaimResult> {
  const lockPath = join(dataRoot, KNOTPORTD_LOCK_FILE_NAME)
  const result = (
    status: KnotportdStaleLockReclaimStatus,
    message: string,
    evidence?: KnotportdStaleLockEvidence
  ): KnotportdStaleLockReclaimResult => ({
    status,
    exitCode: KNOTPORTD_STALE_LOCK_RECLAIM_EXIT_CODES[status],
    lockPath,
    message,
    ...(evidence ? { evidence } : {})
  })
  const contents = readBoundedLockFile(lockPath)
  if (contents === null) {
    // Permission or I/O errors can hide a lock; only absence permits none.
    return lockIsAbsent(lockPath)
      ? result(
          'none',
          `No knotportd instance lock at ${lockPath}. If a start reported a lock in another data ` +
            `root, re-run with ${KNOTPORTD_STALE_LOCK_DATA_ROOT_FLAG} and the directory it named.`
        )
      : result('refused', `The lock ${lockPath} cannot be read. Check it by hand.`)
  }
  const holder = parseKnotportdInstanceLockRecord(contents)
  if (!holder) {
    return result('refused', `The lock ${lockPath} is not a complete record. Check it by hand.`)
  }
  if (options.expectNonce !== undefined && holder.nonce !== options.expectNonce) {
    return result('refused', 'The lock changed after you checked it. Check it again.')
  }
  const currentBoot = (hooks.bootId ?? currentBootId)()
  const checked = await checkStaleLock(dataRoot, lockPath, holder, currentBoot, hooks)
  if ('refusal' in checked) {
    return result('refused', `${checked.refusal} Not reclaiming ${lockPath}.`)
  }
  const { evidence } = checked
  const found =
    `${holder.role === 'desktop' ? 'The Knotport desktop app' : 'knotportd'} pid ${evidence.pid} on ` +
    `host ${evidence.host} took ${lockPath} ${evidence.ageMinutes} minutes ago, in boot ` +
    `${evidence.bootId} (this machine is now in boot ${evidence.currentBootId}), and nothing ` +
    'answers on this machine at its endpoints. The host name and boot checks cannot rule out ' +
    'another machine with the same host name that shares this home.'
  if (!options.yes) {
    return result(
      'eligible',
      `${found}\nMake sure no other machine sharing this home runs Knotport for this profile, then ` +
        'run the same command again with --yes added.',
      evidence
    )
  }
  try {
    // Normal acquisition rechecks identity and atomically reclaims only this record.
    acquireKnotportdInstanceLock(dataRoot, {
      ...hooks.lockHooks,
      reclaimHintRuntime: options.hintRuntime,
      // Also reclaim abandoned reclaimers from earlier boots of this host.
      reclaimConfirmed: (record, role) =>
        role === 'holder'
          ? record.nonce === holder.nonce
          : record.host === holder.host && !!record.bootId && record.bootId !== currentBoot
    }).release()
  } catch (error) {
    return result('refused', error instanceof Error ? error.message : String(error), evidence)
  }
  return result('reclaimed', `${found}\nReclaimed ${lockPath}. Knotport can start now.`, evidence)
}

async function checkStaleLock(
  dataRoot: string,
  lockPath: string,
  holder: KnotportdLockRecord,
  bootId: string | null,
  hooks: KnotportdStaleLockReclaimHooks
): Promise<{ refusal: string } | { evidence: KnotportdStaleLockEvidence }> {
  const machineIdentity = (hooks.machineIdentity ?? profileStateAccessMachineIdentity)()
  // Judge as a normal start does, so "a normal start reclaims it" stays true.
  const self = knotportdLockSelf(
    { ...(machineIdentity ? { machineIdentity } : {}), ...(bootId ? { bootId } : {}) },
    (hooks.now ?? Date.now)(),
    hooks.bootStartedAtMs?.()
  )
  const locality = knotportdLockHolderLocality(knotportdLockPeer(holder, lockPath), self, () =>
    (hooks.dataRootIsOnLocalDisk ?? knotportdDataRootIsOnLocalDisk)(dataRoot)
  )
  if (locality === 'local') {
    return {
      refusal:
        'This machine can judge this lock itself, so a normal start reclaims it if its holder exited.'
    }
  }
  if (locality === 'foreign') {
    return { refusal: 'The lock was written by another machine (a different machine id).' }
  }
  const host = (hooks.hostname ?? hostname)()
  if (!holder.host) {
    return {
      refusal: 'The lock does not record which host wrote it (an older knotportd wrote it).'
    }
  }
  if (holder.host !== host) {
    return { refusal: `The lock was written on host ${holder.host}, not this host (${host}).` }
  }
  if (!holder.bootId || !bootId) {
    return { refusal: 'The lock or this machine has no boot id to compare.' }
  }
  const now = (hooks.now ?? Date.now)()
  const writtenMs = Math.max(Date.parse(holder.acquiredAt), statOrNull(lockPath)?.mtimeMs ?? now)
  if (!(now - writtenMs >= KNOTPORTD_LOCK_FRESH_MS)) {
    return { refusal: `The lock is less than ${KNOTPORTD_LOCK_FRESH_MS / 60_000} minutes old.` }
  }
  const endpoints = await holderEndpoints(dataRoot, holder.pid)
  if (!endpoints) {
    return { refusal: 'The runtime record in the data root cannot be read.' }
  }
  const probe = hooks.probeEndpoint ?? probeKnotportdEndpoint
  for (const endpoint of endpoints) {
    const answer = await probe(endpoint)
    if (answer === 'answers') {
      return {
        refusal: `Something on this machine answers at ${endpoint}, so it may still be running.`
      }
    }
    if (answer === 'unknown') {
      return { refusal: `Whether anything answers at ${endpoint} could not be checked.` }
    }
  }
  return {
    evidence: {
      pid: holder.pid,
      host: holder.host,
      bootId: holder.bootId,
      currentBootId: bootId,
      ageMinutes: Math.round((now - writtenMs) / 60_000),
      nonce: holder.nonce
    }
  }
}

function currentBootId(): string | null {
  return readKnotportdProcessIncarnation(process.pid)?.bootId ?? null
}

function lockIsAbsent(path: string): boolean {
  try {
    statSync(path)
    return false
  } catch (error) {
    return hasErrorCode(error, 'ENOENT')
  }
}

function statOrNull(path: string): { mtimeMs: number } | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

export function printKnotportdStaleLockReclaimResult(
  result: KnotportdStaleLockReclaimResult,
  json: boolean
): void {
  if (json) {
    console.log(JSON.stringify(result))
    return
  }
  ;(result.status === 'reclaimed' ? console.log : console.error)(result.message)
}

export async function runKnotportdStaleLockReclaimCommandAndExit(argv: string[]): Promise<never> {
  const args = argv.slice(1)
  const json = args.includes('--json')
  const valueFlags = [KNOTPORTD_STALE_LOCK_DATA_ROOT_FLAG, KNOTPORTD_STALE_LOCK_EXPECT_NONCE_FLAG]
  const valueIndexes = valueFlags.map((flag) => args.indexOf(flag)).filter((index) => index !== -1)
  const valueOf = (flag: string): string | undefined => {
    const index = args.indexOf(flag)
    return index === -1 ? undefined : (args[index + 1] ?? '')
  }
  const dataRoot = valueOf(KNOTPORTD_STALE_LOCK_DATA_ROOT_FLAG) ?? resolveUserDataPath()
  const expectNonce = valueOf(KNOTPORTD_STALE_LOCK_EXPECT_NONCE_FLAG)
  const unknown = args.filter(
    (arg, index) =>
      !['--yes', '--json', ...valueFlags].includes(arg) && !valueIndexes.includes(index - 1)
  )
  // Reject missing flag values before they can select another data root or nonce.
  const badValue = (value: string | undefined): boolean =>
    value !== undefined && (!value.trim() || value.startsWith('-'))
  if (!dataRoot || badValue(dataRoot) || badValue(expectNonce) || unknown.length) {
    console.error(
      `Usage: knotportd ${KNOTPORTD_RECLAIM_STALE_LOCK_FLAG} [${KNOTPORTD_STALE_LOCK_DATA_ROOT_FLAG} <dir>] [${KNOTPORTD_STALE_LOCK_EXPECT_NONCE_FLAG} <nonce>] [--yes] [--json]`
    )
    process.exit(KNOTPORTD_STALE_LOCK_RECLAIM_EXIT_CODES.refused)
  }
  const result = await reclaimStaleKnotportdInstanceLock(dataRoot, {
    yes: args.includes('--yes'),
    ...(expectNonce !== undefined ? { expectNonce } : {}),
    hintRuntime: { execPath: process.execPath, entry: process.argv[1] }
  })
  printKnotportdStaleLockReclaimResult(result, json)
  process.exit(result.exitCode)
}
