// Consume slot stop files; retain validated instance-bound requests as evidence until exit is proven.
import { unlinkSync, watch, type FSWatcher } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  KNOTPORTD_STOP_REQUEST_FILENAME,
  type KnotportdManagedStopContext,
  type KnotportdManagedStopRequest
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import {
  knotportdManagedStopRequestPath,
  validateKnotportdManagedStopRequest
} from './knotportd-managed-stop-request'
import { claimKnotportdManagedStopDecision } from './knotportd-managed-stop-decision'
import { cancelKnotportdManagedStop } from './knotportd-managed-stop-cancellation'
import {
  holdKnotportdTerminalAdmissionUntilExit,
  ownsKnotportdStopAdmissionFence
} from './knotportd-stop-terminal-admission'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'
import { watchedDirectoryDeletionCheck } from '../../../../shared/file-watch/windows-deleted-directory-watch'
import { KNOTPORTD_MANAGED_STOP_PREPARE_DEADLINE_MS } from './knotportd-stop-deadlines'
import { runBoundedKnotportdStopPrepare } from './knotportd-bounded-stop-prepare'

export type KnotportdStopRequestListener = { close(): void }

const DEFAULT_POLL_INTERVAL_MS = 1_000

function listenForRequest<T>(
  requestPath: string,
  consume: (path: string) => T | null,
  onRequest: (request: T) => void,
  pollIntervalMs: number
): KnotportdStopRequestListener {
  let closed = false
  let lastFailure: string | null = null
  const check = (): void => {
    if (closed) {
      return
    }
    let request: T | null
    try {
      request = consume(requestPath)
    } catch (error) {
      if (!hasErrorCode(error, 'ENOENT')) {
        const failure = error instanceof Error ? error.message : String(error)
        if (failure !== lastFailure) {
          lastFailure = failure
          console.error(`[knotportd] refused stop request at ${requestPath}:`, error)
        }
      }
      return
    }
    if (request === null) {
      return
    }
    closed = true
    stop()
    onRequest(request)
  }
  const isDirectoryDeleted = watchedDirectoryDeletionCheck(dirname(requestPath))
  let watcher: FSWatcher | null = null
  try {
    watcher = watch(dirname(requestPath), (event, changed) => {
      if (isDirectoryDeleted(event, changed)) {
        // Closing ends libuv's re-arm loop; polling still delivers requests.
        watcher?.close()
        return
      }
      if (!changed || basename(String(changed)) === basename(requestPath)) {
        check()
      }
    })
    watcher.on('error', (error) => console.error('[knotportd] stop-request watcher failed:', error))
    watcher.unref()
  } catch (error) {
    // Polling still delivers requests when filesystem watching fails.
    console.error('[knotportd] stop-request watcher could not start:', error)
  }
  const poll = setInterval(check, pollIntervalMs)
  poll.unref()
  const stop = (): void => {
    watcher?.close()
    clearInterval(poll)
  }
  check()
  return {
    close: () => {
      closed = true
      stop()
    }
  }
}

export function installKnotportdStopRequestListeners(
  onRequest: (managedStop?: KnotportdManagedStopRequest) => void,
  options: {
    installRoot: string
    managedStop?: KnotportdManagedStopContext
    /** Optional bounded preparation before onRequest; callers may instead prepare inside shutdown. */
    beforeManagedStop?: (request: KnotportdManagedStopRequest, signal: AbortSignal) => Promise<void>
    prepareDeadlineMs?: number
    pollIntervalMs?: number
  }
): KnotportdStopRequestListener {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const prepareDeadlineMs = Math.max(
    0,
    options.prepareDeadlineMs ?? KNOTPORTD_MANAGED_STOP_PREPARE_DEADLINE_MS
  )
  // Initial checks can close listeners synchronously before setup returns.
  const listeners: KnotportdStopRequestListener[] = []
  const close = (): void => {
    for (const listener of listeners) {
      listener.close()
    }
  }
  listeners.push(
    listenForRequest(
      join(options.installRoot, KNOTPORTD_STOP_REQUEST_FILENAME),
      (path) => {
        unlinkSync(path)
        return true
      },
      () => onRequest(),
      pollIntervalMs
    )
  )
  const managedStop = options.managedStop
  if (managedStop) {
    const prepare = options.beforeManagedStop
    listeners.push(
      listenForRequest(
        knotportdManagedStopRequestPath(managedStop.instance),
        (path) => {
          const request = validateKnotportdManagedStopRequest(managedStop, path)
          const decision = claimKnotportdManagedStopDecision(request, 'dispatched', () =>
            ownsKnotportdStopAdmissionFence(request)
          )
          if (decision !== 'dispatched') {
            cancelKnotportdManagedStop(request, decision)
            if (decision === 'canceled') {
              throw new Error('knotportd_managed_stop_canceled')
            }
            return null
          }
          if (request.admissionDeadline !== undefined) {
            holdKnotportdTerminalAdmissionUntilExit()
          }
          return request
        },
        (request) => {
          close()
          if (!prepare) {
            onRequest(request)
            return
          }
          void runBoundedKnotportdStopPrepare(
            (signal) => prepare(request, signal),
            prepareDeadlineMs,
            `[knotportd] managed stop preparation exceeded ${prepareDeadlineMs}ms — continuing shutdown`
          ).finally(() => onRequest(request))
        },
        pollIntervalMs
      )
    )
  }
  return { close }
}
