// Where an item's linked worker is, by its Dispatch: the host finds it (reopening a terminal Knotport closed),
// so a worker opens even when the Chats tree hasn't loaded its page.
import {
  structuredSessionOpenFailure,
  type StructuredSessionOpenFailure
} from '../../../../src/shared/agent-session/view/open-structured-agent-session'
import type { BotChatTreeWorker } from '../../../../src/shared/bots/bot-chat-tree'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import { mobileStructuredSessionOpenMessage } from '../../session/native-chat/agent-session/mobile-structured-session-open-message'
import { openMobileStructuredSession } from '../../session/native-chat/agent-session/open-mobile-structured-session'
import { openMobileAgentMessageTerminal } from '../../session/tabs/mobile-agent-message-terminal'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/structured-agent-session-projection'
import { rpcClientForExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'

/** Where a bot's workers are reached from. */
export type BotWorkerHost = {
  /** The bot's own computer, as this phone names it. */
  botHostId: ExecutionHostId | undefined
  /** The paired desktop's, which say whether it relays to its servers. */
  hostCapabilities: readonly string[]
}

const NOT_FOUND: StructuredSessionOpenFailure = { reason: 'unknown', beforeEffects: true }

function runtimeHostOf(hostId: string | undefined): ExecutionHostId | null {
  const host = parseExecutionHostId(hostId)
  return host?.kind === 'runtime' ? host.id : null
}

/** Whether the record says which computer this phone reaches the worker on. A remote worker with no
 *  host named could be on any of them, and another server's own pairings are not this phone's. */
function workerHostKnown(worker: BotChatTreeWorker, botHostId: ExecutionHostId | undefined) {
  const named = runtimeHostOf(worker.hostId)
  const botServer = runtimeHostOf(botHostId)
  return named ? botServer === null || botServer === named : worker.host !== 'remote'
}

/** The host a worker's session opens on: the bot's own, but for one its desktop runs on a paired server. */
export function botWorkerExecutionHost(
  worker: BotChatTreeWorker,
  botHostId: ExecutionHostId | undefined
): ExecutionHostId | undefined {
  const named = runtimeHostOf(worker.hostId)
  return named && runtimeHostOf(botHostId) === null ? named : botHostId
}

/** The worker's place, its host as the one that opened it: the bot's own, or the paired server that
 *  one started it on. */
async function locateBotItemWorker(
  client: RpcClient,
  dispatchId: string,
  { botHostId, hostCapabilities }: BotWorkerHost,
  current: () => boolean
): Promise<
  | Pick<BotChatTreeWorker, 'worktreeId' | 'paneKey' | 'hostId' | 'host'>
  | { failure: StructuredSessionOpenFailure }
> {
  const deadline = Date.now() + 15_000
  const ask = (asked: RpcClient) =>
    openMobileStructuredSession({
      client: asked,
      current,
      source: {
        kind: 'sender',
        party: { address: `dispatch:${dispatchId}`, terminalHandle: null, knotportSessionId: null },
        messageIds: []
      }
    })
  const serverOf = (answer: Awaited<ReturnType<typeof ask>>): string | undefined =>
    answer.kind === 'terminal'
      ? answer.environmentId
      : answer.kind === 'failed' && 'pairedServer' in answer.failure
        ? answer.failure.pairedServer
        : undefined
  try {
    let on = client
    let place: Pick<BotChatTreeWorker, 'hostId' | 'host'> = { hostId: undefined, host: 'local' }
    let result = await ask(client)
    const server = serverOf(result)
    if (server) {
      const hostId = toRuntimeExecutionHostId(server)
      // Only the paired desktop's servers are this phone's to reach.
      const reached =
        (botHostId ?? LOCAL_EXECUTION_HOST_ID) === LOCAL_EXECUTION_HOST_ID
          ? rpcClientForExecutionHost(client, hostCapabilities, hostId)
          : null
      if (!reached) {
        return { failure: NOT_FOUND }
      }
      on = reached
      place = { hostId, host: 'remote' }
      if (result.kind === 'failed') {
        result = await ask(on)
        if (serverOf(result)) {
          return { failure: NOT_FOUND }
        }
      }
    }
    switch (result.kind) {
      case 'opened':
        return {
          worktreeId: result.target.worktreeId,
          paneKey: chatPaneKey(result.target.sessionId),
          ...place
        }
      case 'terminal': {
        const opened = await openMobileAgentMessageTerminal(on, result.handle, current, deadline)
        return 'failure' in opened ? opened : { ...opened, ...place }
      }
      case 'failed':
        return { failure: result.failure }
      case 'superseded':
        return { failure: NOT_FOUND }
    }
  } catch (error) {
    return { failure: structuredSessionOpenFailure(error) }
  }
}

/** Opens a worker at its known pane; a chat worker, or one with no place loaded, where the host finds its
 *  Dispatch (its chat, a `/clear` successor's, or a reopened terminal). One whose computer its record
 *  does not tell opens only where its Dispatch finds it: several can have a workspace of the same id. */
export function openBotItemWorker(
  worker: BotChatTreeWorker,
  deps: {
    client: RpcClient | null
    loaded: readonly BotChatTreeWorker[]
    open: (worker: BotChatTreeWorker) => void
    current: () => boolean
    showToast: (message: string) => void
  } & BotWorkerHost
): void {
  const known =
    (worker.dispatchId && deps.loaded.find((entry) => entry.dispatchId === worker.dispatchId)) ||
    worker
  const { dispatchId } = known
  const notify = ({ reason, surface, workspaceKind }: StructuredSessionOpenFailure): void =>
    deps.showToast(mobileStructuredSessionOpenMessage(reason, known.title, surface, workspaceKind))
  const hostKnown = workerHostKnown(known, deps.botHostId)
  if (hostKnown && known.worktreeId && (known.paneKey || !dispatchId || !deps.client)) {
    deps.open(known)
    return
  }
  if (!deps.client || !dispatchId) {
    if (!hostKnown) {
      notify(NOT_FOUND)
    }
    return
  }
  void locateBotItemWorker(deps.client, dispatchId, deps, deps.current).then((found) => {
    if (!('failure' in found)) {
      deps.open({ ...known, ...found })
    } else if (deps.current()) {
      notify(found.failure)
    }
  })
}
