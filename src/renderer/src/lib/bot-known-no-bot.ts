import { useSyncExternalStore } from 'react'
import { subscribeToBotCatalog } from './bot-catalog'
import { readBotCatalogLoadFailed, readKnownNoBot } from './bot-catalog-snapshot'

const readNotKnown = (): boolean => false
const subscribeToNothing = (): (() => void) => () => {}

/** `readKnownNoBot`, kept current (and the bot lists read) while `enabled`; false while it isn't. */
export function useKnownNoBot(enabled: boolean): boolean {
  const read = enabled ? readKnownNoBot : readNotKnown
  return useSyncExternalStore(enabled ? subscribeToBotCatalog : subscribeToNothing, read, read)
}

/** Whether the bot catalog failed to load with no bots available and no live read pending. */
export function useBotCatalogLoadFailed(enabled: boolean): boolean {
  const read = enabled ? readBotCatalogLoadFailed : readNotKnown
  return useSyncExternalStore(enabled ? subscribeToBotCatalog : subscribeToNothing, read, read)
}
