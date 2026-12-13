import { join } from 'node:path'
import { KNOTPORTD_LOCK_FILE_NAME } from '../../knotportd/instance-lock/knotportd-lock-filename'
import { trackKnotportdProfileLock } from '../../knotportd/instance-lock/knotportd-instance-lock-hold'
import {
  resolveWorkerThreadEntryPath,
  currentWorkerEntryLayout
} from '../../worker-threads/worker-thread-entry-path'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import type {
  DesktopProfileLockWorkerRequest,
  DesktopProfileLockWorkerResponse
} from './desktop-profile-lock-worker-protocol'

export function acquireMacDesktopProfileLocks(
  request: DesktopProfileLockWorkerRequest,
  onExclusivityLost: () => void,
  workerPath = resolveWorkerThreadEntryPath(
    currentWorkerEntryLayout(__dirname),
    'desktop-profile-lock-worker-entry.js'
  )
): Promise<() => Promise<void>> {
  const worker = spawnWorkerThread(workerPath, {
    name: 'knotport-desktop-profile-lock',
    workerData: request,
    execArgv: []
  })
  const untrack: (() => void)[] = []
  const exited = Promise.withResolvers<void>()
  const result = Promise.withResolvers<() => Promise<void>>()
  let acquired = false
  let releasing = false
  let lost = false
  let failure: Error | undefined
  const timeout = setTimeout(() => {
    failure = new Error('Desktop profile lock acquisition timed out.')
    void worker.terminate().catch(() => {})
  }, 15_000)
  const lose = () => {
    if (!lost) {
      lost = true
      untrack.splice(0).forEach((stop) => stop())
      onExclusivityLost()
    }
  }
  const release = (): Promise<void> => {
    if (!releasing && worker.threadId !== -1) {
      releasing = true
      untrack.splice(0).forEach((stop) => stop())
      worker.ref()
      worker.postMessage('release')
    }
    return exited.promise
  }
  worker.on('message', (message: DesktopProfileLockWorkerResponse) => {
    switch (message.type) {
      case 'acquired': {
        const expected = [request.profilePath, request.ownerDirectory].map((directory) =>
          join(directory, KNOTPORTD_LOCK_FILE_NAME)
        )
        if (
          acquired ||
          failure ||
          message.locks.length !== expected.length ||
          message.locks.some(
            ({ path, record }, index) =>
              path !== expected[index] || record.pid !== process.pid || !record.nonce
          )
        ) {
          failure = new Error('The desktop lock worker returned an invalid ownership record.')
          void release()
          return
        }
        clearTimeout(timeout)
        for (const { path, record } of message.locks) {
          untrack.push(trackKnotportdProfileLock(path, record))
        }
        acquired = true
        worker.unref()
        result.resolve(release)
        return
      }
      case 'failed':
        failure = new Error(message.message)
        return
      case 'lost':
        lose()
        break
      case 'released':
        break
    }
  })
  worker.on('error', (error) => {
    failure = error
  })
  worker.once('exit', () => {
    clearTimeout(timeout)
    if (acquired && !releasing) {
      lose()
    }
    if (!acquired) {
      result.reject(
        failure ?? new Error('The desktop profile lock worker exited before admission.')
      )
    }
    exited.resolve()
  })
  return result.promise
}
