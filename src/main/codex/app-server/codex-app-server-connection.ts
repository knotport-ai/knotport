import type { ProviderProcessSpawner } from '../../provider-process/provider-process-spawn'
import { spawnProcess } from '@knotport/process-host'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { buildCodexAppServerExitError } from './codex-app-server-exit-error'
import { withProviderSpawnAbsence } from '../../provider-process/provider-executable-missing'
import { afterProviderOutputDrains } from '../../provider-process/provider-exit-output-drain'
import { finishCodexAppServerLaunch } from './codex-app-server-handshake'
import { CodexAppServerTimeoutError } from './codex-app-server-session'
import { createCodexAppServerRecordDispatcher } from './codex-app-server-record-dispatch'
import { createCodexRecordReader } from './codex-agent-message-delta-merging'
import { withProviderRequestTimeout } from '../../provider-process/provider-request-timeout'
import { withLostProviderOutcome } from '../../provider-process/provider-process-exit-status'
import type {
  CodexAppServerConnection,
  CodexAppServerConnectionHandlers
} from './codex-app-server-connection-types'
import type { CodexAppServerRelayAs } from './codex-app-server-relay'
import {
  codexBotOwnerTurnReply,
  endCodexBotOwnerInputOnFailure
} from './codex-app-server-owner-turn'
import {
  ordinaryOwnerInputCurrent,
  releaseOrdinaryOwnerChild
} from '../../security/ordinary-owner-execution'
import { isCodexAppServerRequestError } from './codex-app-server-request-error'
import { codexShellRequestParams } from './codex-app-server-shell-config'
import { incomingFrames } from './codex-app-server-incoming'
import { startCodexAppServerProcess } from './codex-app-server-process'

// Structured chat needs a persistent transport for approvals and streamed turns.
export type CodexAppServerLaunch = ProviderProcessLaunch

export const DEFAULT_CODEX_REQUEST_TIMEOUT_MS = 30_000

/** Builds the transport so an owner can record its process before initialization. */
async function connectCodexAppServer(
  launch: CodexAppServerLaunch,
  handlers: CodexAppServerConnectionHandlers = {},
  spawnImpl: ProviderProcessSpawner,
  initialize: boolean,
  relayAs?: CodexAppServerRelayAs
): Promise<CodexAppServerConnection> {
  const {
    ordinary,
    botTurn,
    shellPath,
    relayed,
    managed,
    child,
    tree,
    keptInitialize,
    requestFloor,
    validateInput,
    ordinaryThreadModes
  } = await startCodexAppServerProcess(launch, spawnImpl, relayAs)

  // A reattached agent already saw the last app's requests; new ids start above them.
  let nextRequestId = requestFloor + 1
  let closing = false
  let closesInFlight = 0
  let exitReported = false
  // Several listeners can report one failure; preserve its first, specific cause.
  let terminalError: Error | null = null

  function buildExitError(cause?: Error, protocolFailure = false): Error {
    const error = buildCodexAppServerExitError(managed.stderrTail(), cause, protocolFailure)
    return withLostProviderOutcome(withProviderSpawnAbsence(error, managed.spawnAbsence), child)
  }

  const dispatcher = createCodexAppServerRecordDispatcher({
    handlers,
    writeResponse,
    previousAppRequestsThrough: requestFloor,
    onProtocolFailure: (error) => {
      handleUnexpectedEnd(error, true)
      void managed.close()
    }
  })

  // Pending calls fail once output drained, so an answer written just before exit still settles
  // its call; the owner is notified only once root exit is proven.
  function handleUnexpectedEnd(cause?: Error, protocolFailure = false): void {
    botTurn?.forget()
    if (!terminalError) {
      const error = buildExitError(cause, protocolFailure)
      terminalError = error
      handlers.onClose?.(error)
      if (protocolFailure) {
        dispatcher.failPending(error)
      } else {
        afterProviderOutputDrains(child.stdout, () => dispatcher.failPending(error), child)
      }
    }
    withLostProviderOutcome(terminalError, child)
    if (ordinary && managed.rootVerdict === 'exited') {
      releaseOrdinaryOwnerChild(ordinary.sessionId, ordinary.fence)
    }
    if (managed.rootVerdict === 'exited' && closesInFlight === 0 && !exitReported) {
      exitReported = true
      handlers.onExit?.(terminalError, { expected: closing })
    }
  }

  child.on('error', (error) => handleUnexpectedEnd(error))
  managed.onExit(() => handleUnexpectedEnd())
  child.stdin.on('error', (error) => {
    // Broken pipes invalidate the transport; during close, fail calls without claiming root exit.
    if (closing) {
      dispatcher.failPending(error)
      return
    }
    handleUnexpectedEnd(error)
    void managed.close()
  })

  const recordReader = createCodexRecordReader({
    stdout: child.stdout,
    ...incomingFrames(handlers, dispatcher, ordinary, botTurn),
    onFatal: (error) => {
      handleUnexpectedEnd(error, true)
      void managed.close()
    }
  })

  function sendLine(payload: Record<string, unknown>): void {
    child.stdin.write(`${JSON.stringify(payload)}\n`)
  }

  function notify(method: string, params?: Record<string, unknown>): void {
    if (managed.rootVerdict === 'exited' || terminalError) {
      return
    }
    // The kept agent was initialized by the app that started it.
    if (keptInitialize !== null && method === 'initialized') {
      return
    }
    try {
      sendLine(params === undefined ? { method } : { method, params })
    } catch {
      // Fire-and-forget; the next request surfaces a dead child.
    }
  }

  function request(
    method: string,
    params?: Record<string, unknown>,
    options: { timeoutMs?: number | null; onReply?: (result?: unknown) => void } = {}
  ): Promise<unknown> {
    if (closing) {
      return Promise.reject(new Error(`codex app-server connection is closed (${method})`))
    }
    if (terminalError) {
      return Promise.reject(terminalError)
    }
    if (managed.rootVerdict === 'exited') {
      return Promise.reject(buildExitError())
    }
    if (keptInitialize !== null && method === 'initialize') {
      return Promise.resolve(keptInitialize)
    }
    params = codexShellRequestParams(method, params, shellPath)
    const submittedMessageId = params?.clientUserMessageId
    const rejection = validateInput(method, params)
    if (rejection) {
      return Promise.reject(rejection)
    }
    const id = nextRequestId++
    const timeoutMs =
      options.timeoutMs === undefined ? DEFAULT_CODEX_REQUEST_TIMEOUT_MS : options.timeoutMs
    return new Promise<unknown>((resolve, reject) => {
      const onReply = codexBotOwnerTurnReply(botTurn, method, params, (reply) => {
        if (
          ordinary &&
          method === 'turn/start' &&
          typeof params?.threadId === 'string' &&
          ordinary.inputPermissionMode &&
          typeof submittedMessageId === 'string' &&
          ordinaryOwnerInputCurrent(ordinary, submittedMessageId)
        ) {
          ordinaryThreadModes.set(params.threadId, ordinary.inputPermissionMode)
        }
        options.onReply?.(reply)
      })
      // Null requests are bounded by their caller; timed requests belong to this call.
      const timer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => {
              dispatcher.timeOutPending(id)
              fail(
                withProviderRequestTimeout(
                  new CodexAppServerTimeoutError(
                    `codex app-server ${method} exceeded ${timeoutMs}ms`
                  ),
                  { method, timeoutMs }
                )
              )
            }, timeoutMs)
      const fail = endCodexBotOwnerInputOnFailure(botTurn, method, (error) => {
        // The normal steer fallback applies only to an explicit provider rejection.
        // An unknown write outcome or lost response cannot rearm the submission.
        if (
          ordinary &&
          method === 'turn/steer' &&
          typeof submittedMessageId === 'string' &&
          isCodexAppServerRequestError(error) &&
          ordinaryOwnerInputCurrent(ordinary, submittedMessageId)
        ) {
          ordinary.started = false
          delete ordinary.delegatedBy
        }
        reject(error)
      })
      dispatcher.addPending(id, { method, resolve, reject: fail, timer, onReply })
      try {
        sendLine(params === undefined ? { method, id } : { method, id, params })
      } catch (error) {
        dispatcher.deletePending(id)
        clearTimeout(timer)
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  function writeResponse(payload: Record<string, unknown>): void {
    if (
      managed.rootVerdict === 'exited' ||
      terminalError ||
      child.stdin.destroyed ||
      !child.stdin.writable
    ) {
      return
    }
    try {
      sendLine(payload)
    } catch {
      // The turn that asked is already gone with the child.
    }
  }

  function close(): Promise<boolean> {
    botTurn?.end()
    if (!closing) {
      handlers.onClose?.(terminalError ?? new Error('codex app-server connection closed'))
    }
    closing ||= managed.rootVerdict !== 'exited'
    closesInFlight += 1
    return managed
      .close(tree)
      .then((result) => {
        if (result.root === 'exited' && !exitReported) {
          exitReported = true
          handlers.onExit?.(terminalError ?? buildExitError(), { expected: closing })
        }
        dispatcher.failPending(new Error('codex app-server connection closed'))
        return result.root === 'exited' || result.killDelivered === true
      })
      .finally(() => {
        closesInFlight -= 1
        if (managed.rootVerdict === 'exited') {
          handleUnexpectedEnd()
        }
      })
  }

  const connection: CodexAppServerConnection = {
    get pid() {
      return child.pid
    },
    get watcherPid() {
      return child.watcherPid
    },
    get closed() {
      return closing || managed.rootVerdict === 'exited' || terminalError !== null
    },
    get processTreeUnproven() {
      const result = connection.closeResult
      return result?.root === 'exited' && result.tree !== 'exited'
    },
    get closeResult() {
      const result = managed.lastCloseResult
      return result && managed.rootVerdict === 'exited'
        ? { ...result, root: 'exited' as const }
        : result
    },
    request,
    notify,
    respond: (id, result) => writeResponse({ id, result }),
    respondWithError: (id, code, message) => writeResponse({ id, error: { code, message } }),
    pauseReading: recordReader.pause,
    resumeReading: recordReader.resume,
    close,
    ...(relayed ? { relay: relayed.connectionRelay } : {})
  }

  return finishCodexAppServerLaunch(connection, child, initialize, handlers, buildExitError)
}

/** Publishes the transport after its process identity is recorded, before initialization. */
export function spawnCodexAppServerConnection(
  launch: CodexAppServerLaunch,
  handlers: CodexAppServerConnectionHandlers = {},
  spawnImpl: ProviderProcessSpawner = spawnProcess
): Promise<CodexAppServerConnection> {
  return connectCodexAppServer(launch, handlers, spawnImpl, false)
}

/** An app-server run under the terminal daemon where it can, so it outlives a restart. */
export function spawnRelayedCodexAppServerConnection(
  relayAs: CodexAppServerRelayAs
): typeof spawnCodexAppServerConnection {
  return (launch, handlers = {}) =>
    connectCodexAppServer(launch, handlers, spawnProcess, false, relayAs)
}

export function openCodexAppServerConnection(
  launch: CodexAppServerLaunch,
  handlers: CodexAppServerConnectionHandlers = {},
  spawnImpl: ProviderProcessSpawner = spawnProcess
): Promise<CodexAppServerConnection> {
  return connectCodexAppServer(launch, handlers, spawnImpl, true)
}
