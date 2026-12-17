// Dedicated worker-thread entry for per-account direct-chat SQLite persistence (`ChatStore`),
// keeping all SQL and database file creation off Electron main.
import { parentPort } from 'node:worker_threads'
import type { AccountId } from '../../../shared/conversations/people'
import { installWorkerSendLedger } from '../../worker-threads/worker-send-ledger'
import { preparePrivateCopilotDatabase } from '../private-copilot/private-copilot-database-init'
import { ChatStore } from './chat-store'
import {
  isChatStoreMutatingOp,
  isChatStoreWorkerOp,
  type ChatStoreWorkerOp
} from './chat-store-ops'
import type {
  ChatStoreProjection,
  ChatStoreWorkerRequest,
  ChatStoreWorkerResponse
} from './chat-store-worker-protocol'

installWorkerSendLedger('knotport-people-chat-store')

const IDLE_SHRINK_MS = 30_000
let idleShrinkTimer: ReturnType<typeof setTimeout> | undefined

const opened = new Map<string, ChatStore>()

function storeKey(accountId: AccountId, dbPath: string): string {
  return `${accountId}\0${dbPath}`
}

async function ensureStore(accountId: AccountId, dbPath: string): Promise<ChatStore> {
  const key = storeKey(accountId, dbPath)
  let store = opened.get(key)
  if (!store) {
    store = await ChatStore.open(accountId, dbPath)
    opened.set(key, store)
  }
  return store
}

function readProjection(store: ChatStore): ChatStoreProjection {
  return {
    syncHead: store.getSyncHead(),
    conversationsByPeer: store.listConversationsByPeer(),
    groups: store.listGroups(),
    botSessionIdsByConversation: store.listBotSessionIdsByConversation(),
    hasUndeliveredOutgoing: store.hasUndeliveredOutgoing()
  }
}

function invokeOp(store: ChatStore, op: ChatStoreWorkerOp, args: readonly unknown[]): unknown {
  const method: (...params: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed the worker boundary from a typed ChatStoreSession method of the same op.
  return method.apply(store, args as never[])
}

export async function handleChatStoreWorkerRequest(
  request: ChatStoreWorkerRequest
): Promise<ChatStoreWorkerResponse> {
  try {
    if (request.op === 'preparePrivateCopilot') {
      preparePrivateCopilotDatabase(request.dbPath)
      return { id: request.id, ok: true, value: null }
    }
    if (request.op === 'open') {
      const store = await ensureStore(request.accountId, request.dbPath)
      return { id: request.id, ok: true, value: null, projection: readProjection(store) }
    }
    if (request.op === 'close') {
      const key = storeKey(request.accountId, request.dbPath)
      const existing = opened.get(key)
      if (existing) {
        opened.delete(key)
        existing.close()
      }
      return { id: request.id, ok: true, value: null }
    }
    if (!isChatStoreWorkerOp(request.op)) {
      throw new Error(`Unknown people chat store operation: ${request.op}`)
    }
    const store = await ensureStore(request.accountId, request.dbPath)
    const value = invokeOp(store, request.op, request.args)
    if (isChatStoreMutatingOp(request.op)) {
      return { id: request.id, ok: true, value, projection: readProjection(store) }
    }
    return { id: request.id, ok: true, value }
  } catch (error) {
    return {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function clearIdleShrink(): void {
  if (idleShrinkTimer !== undefined) {
    clearTimeout(idleShrinkTimer)
    idleShrinkTimer = undefined
  }
}

function scheduleIdleShrink(): void {
  clearIdleShrink()
  idleShrinkTimer = setTimeout(() => {
    idleShrinkTimer = undefined
    for (const store of opened.values()) {
      store.shrinkMemory()
    }
  }, IDLE_SHRINK_MS)
  idleShrinkTimer.unref?.()
}

export function closeAllChatWorkerStores(): void {
  clearIdleShrink()
  for (const store of opened.values()) {
    store.close()
  }
  opened.clear()
}

const port = parentPort
if (port) {
  let chain = Promise.resolve()
  port.on('message', (request: ChatStoreWorkerRequest) => {
    clearIdleShrink()
    chain = chain
      .then(() => handleChatStoreWorkerRequest(request))
      .then((response) => {
        try {
          port.postMessage(response)
        } catch (error) {
          port.postMessage({
            id: request.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error)
          })
        }
        scheduleIdleShrink()
      })
      .catch((error: unknown) => {
        try {
          port.postMessage({
            id: request.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error)
          })
        } catch {
          // Port closed or response could not be cloned.
        }
        scheduleIdleShrink()
      })
  })
  port.on('close', closeAllChatWorkerStores)
}
