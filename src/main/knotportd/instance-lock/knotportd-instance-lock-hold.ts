// Holding the lock means re-proving it on every heartbeat, not only at acquisition.
import { dirname, relative, isAbsolute } from 'node:path'
import { statSync, unlinkSync, utimesSync } from 'node:fs'
import { startKnotportdLockHeartbeat } from './knotportd-lock-clone-machine'
import { readBoundedLockFile } from './knotportd-instance-lock-reclaim'
import {
  describeLockHolder,
  parseKnotportdInstanceLockRecord,
  type KnotportdLockRecord
} from './knotportd-instance-lock-record'
import type { KnotportdUnexpectedExit } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-unexpected-exit'

export type KnotportdInstanceLock = {
  readonly path: string
  readonly record: KnotportdLockRecord
  readonly previousUnexpectedExit: KnotportdUnexpectedExit | null
  /** `keepUnexpectedExit` puts back the crashed run's record this lock reclaimed, so the next
   * start still reports that run; for one-shot tools that must not consume the notice. */
  release(options?: { keepUnexpectedExit?: boolean }): void
}

const ownedProfileLocks = new Map<string, KnotportdLockRecord>()

/** An in-process worker holds the record; callers still prove its current nonce from disk. */
export function trackKnotportdProfileLock(path: string, record: KnotportdLockRecord): () => void {
  ownedProfileLocks.set(path, record)
  return () => {
    if (ownedProfileLocks.get(path)?.nonce === record.nonce) {
      ownedProfileLocks.delete(path)
    }
  }
}

export function ownsKnotportdProfileDirectory(directory: string): boolean {
  for (const [path, record] of ownedProfileLocks) {
    const child = relative(dirname(path), directory)
    if (child.startsWith('..') || isAbsolute(child)) {
      continue
    }
    const current = parseKnotportdInstanceLockRecord(readBoundedLockFile(path) ?? '')
    if (current?.nonce === record.nonce && current.pid === process.pid) {
      return true
    }
  }
  return false
}

type KnotportdLockBeat = 'held' | 'lost' | 'unproven'

function lockIsAbsent(lockPath: string): boolean {
  try {
    return !statSync(lockPath, { throwIfNoEntry: false })
  } catch {
    // Unstattable (e.g. a Windows delete-pending file) proves nothing; the next beat retries.
    return false
  }
}

/** Re-assert ownership: a removed lock lets the next starter in, so re-publish it or yield to its new holder. */
function beatKnotportdInstanceLock(
  lockPath: string,
  record: KnotportdLockRecord,
  publish: () => boolean
): KnotportdLockBeat {
  let current = readBoundedLockFile(lockPath)
  if (current === null && lockIsAbsent(lockPath)) {
    try {
      if (publish()) {
        console.warn(
          `[knotportd] The instance lock ${lockPath} was removed while knotportd ran; restored it.`
        )
        return 'held'
      }
    } catch (error) {
      console.warn('[knotportd] could not restore the removed instance lock:', error)
      return 'unproven'
    }
    // Another starter published between the read and the restore.
    current = readBoundedLockFile(lockPath)
  }
  const holder = parseKnotportdInstanceLockRecord(current ?? '')
  if (!holder) {
    // Starters refuse unreadable records, and torn ones show up as a new holder by the next beat.
    console.warn(`[knotportd] could not read the instance lock ${lockPath} to confirm ownership`)
    return 'unproven'
  }
  if (holder.nonce !== record.nonce) {
    console.error(
      `[knotportd] ${describeLockHolder(holder)} (pid ${holder.pid}) took over the instance lock ` +
        `${lockPath}.`
    )
    return 'lost'
  }
  try {
    const now = new Date()
    utimesSync(lockPath, now, now)
  } catch (error) {
    // A stalled heartbeat lets a machine sharing this machine-id take the lock.
    console.warn('[knotportd] could not refresh the instance lock heartbeat:', error)
  }
  return 'held'
}

export function holdKnotportdInstanceLock(
  lockPath: string,
  record: KnotportdLockRecord,
  publish: () => boolean,
  {
    previousUnexpectedExit,
    restoreReclaimedRecord,
    onExclusivityLost
  }: {
    previousUnexpectedExit: KnotportdUnexpectedExit | null
    /** Republishes the reclaimed record without overwriting a successor's lock. */
    restoreReclaimedRecord?: () => void
    onExclusivityLost: () => void
  }
): KnotportdInstanceLock {
  const untrack = trackKnotportdProfileLock(lockPath, record)
  let released = false
  const stopHeartbeat = startKnotportdLockHeartbeat(() => {
    if (beatKnotportdInstanceLock(lockPath, record, publish) === 'lost') {
      stopHeartbeat()
      onExclusivityLost()
    }
  })
  return {
    path: lockPath,
    record,
    previousUnexpectedExit,
    release: (options) => {
      if (released) {
        return
      }
      released = true
      untrack()
      stopHeartbeat()
      // Re-read ownership before unlinking so a successor’s live runtime cannot be unlocked.
      const current = parseKnotportdInstanceLockRecord(readBoundedLockFile(lockPath) ?? '')
      if (!current || current.nonce !== record.nonce) {
        return
      }
      try {
        unlinkSync(lockPath)
      } catch {
        // Dead-PID leftovers can be reclaimed on the next start.
      }
      if (options?.keepUnexpectedExit && previousUnexpectedExit) {
        restoreReclaimedRecord?.()
      }
    }
  }
}
