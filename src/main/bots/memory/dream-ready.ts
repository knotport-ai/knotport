import type { FoldedLedger } from '../../../shared/bot-memory/ledger'
import { failMemory, type BotMemoryLedgerStore } from './ledger-store'

export type DreamTarget = {
  botId: string
  folder: string
  store: BotMemoryLedgerStore
  mayCommit?: () => boolean
}

export function mustBeAllowed({ mayCommit }: DreamTarget) {
  if (mayCommit?.() === false) {
    failMemory('tidy_now_paused', 'tidy_now_paused')
  }
}

/** Any write to memory writes MEMORY.md anew, so before a bot's first Dream writes, what the owner
 *  changed in the file goes into the ledger. If that fails, the Dream stops with the file as it was. */
export async function readyForDream(target: DreamTarget): Promise<FoldedLedger> {
  const { botId, folder, store } = target
  const state = await store.ensureReady(botId, folder)
  if (state.dreamThrough !== undefined) {
    return state
  }
  mustBeAllowed(target)
  await store.reconcileIdleOwnerEdit(botId, folder)
  return store.ensureReady(botId, folder)
}
