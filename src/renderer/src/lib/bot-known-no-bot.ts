import { useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { subscribeToBotCatalog } from './bot-catalog'
import {
  readBotCatalogLoadFailed,
  readBotCountKnown,
  readBotHostListFailed,
  readBotHostListed,
  readKnownNoBot,
  readLiveBotHostIds
} from './bot-catalog-snapshot'

const readNotKnown = (): boolean => false
const subscribeToNothing = (): (() => void) => () => {}

/** `readKnownNoBot`, kept current (and the bot lists read) while `enabled`; false while it isn't. */
export function useKnownNoBot(enabled: boolean): boolean {
  const read = enabled ? readKnownNoBot : readNotKnown
  return useSyncExternalStore(enabled ? subscribeToBotCatalog : subscribeToNothing, read, read)
}

/** `readBotCountKnown`, kept current while `enabled`; false while it isn't. */
export function useBotCountKnown(enabled: boolean): boolean {
  const read = enabled ? readBotCountKnown : readNotKnown
  return useSyncExternalStore(enabled ? subscribeToBotCatalog : subscribeToNothing, read, read)
}

/** Whether the bot catalog failed to load with no bots available and no live read pending. */
export function useBotCatalogLoadFailed(enabled: boolean): boolean {
  const read = enabled ? readBotCatalogLoadFailed : readNotKnown
  return useSyncExternalStore(enabled ? subscribeToBotCatalog : subscribeToNothing, read, read)
}

/** `readBotCatalogLoadFailed` with a connected computer's list refused, which a retry reads again. */
const readBotCatalogRefused = (): boolean =>
  readBotCatalogLoadFailed() && readLiveBotHostIds().some(readBotHostListFailed)

/** `useBotCatalogLoadFailed` only for a refused read: a computer away refused nothing a retry could reach. */
export function useBotCatalogRefused(enabled: boolean): boolean {
  const read = enabled ? readBotCatalogRefused : readNotKnown
  return useSyncExternalStore(enabled ? subscribeToBotCatalog : subscribeToNothing, read, read)
}

/** Whether a host's bot list has settled at least once in this session. */
export function useHostBotsListed(hostId: ExecutionHostId): boolean {
  return useSyncExternalStore(
    subscribeToBotCatalog,
    () => readBotHostListed(hostId),
    () => readBotHostListed(hostId)
  )
}

/** Whether a host's first bot list read failed this session. */
export function useHostBotsListFailed(hostId: ExecutionHostId): boolean {
  return useSyncExternalStore(
    subscribeToBotCatalog,
    () => readBotHostListFailed(hostId),
    () => readBotHostListFailed(hostId)
  )
}
