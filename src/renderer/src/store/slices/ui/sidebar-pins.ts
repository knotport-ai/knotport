import type { PersistedUIState } from '../../../../../shared/knotport-profiles/persisted-ui-state-types'
import {
  normalizePinnedIds,
  removePinnedIds,
  togglePinnedId
} from '../../../../../shared/sidebar-pins'
import { sidebarStarKey } from '../../../../../shared/sidebar-list/sidebar-pages'
import type { UISliceGet, UISliceSet } from './ui-slice-contract'

const SIDEBAR_PINS_STORAGE_KEY = 'knotport:sidebar-pins:v1'

export type SidebarPinKey =
  | 'pinnedBotIds'
  | 'pinnedBotChatIds'
  | 'pinnedContactIds'
  | 'pinnedGroupIds'

export type SidebarPinsState = Record<SidebarPinKey, readonly string[]>

export type UISliceSidebarPins = SidebarPinsState & {
  togglePinnedBot: (botId: string, aliasIds?: readonly string[]) => void
  togglePinnedBotChat: (sessionId: string, aliasIds?: readonly string[]) => void
  togglePinnedContact: (contactId: string) => void
  togglePinnedGroup: (groupId: string, aliasIds?: readonly string[]) => void
  removePinnedBot: (...ids: string[]) => void
  removePinnedBotChat: (...ids: string[]) => void
  removePinnedContact: (...ids: string[]) => void
  removePinnedGroup: (...ids: string[]) => void
}

const EMPTY_SIDEBAR_PINS: SidebarPinsState = {
  pinnedBotIds: [],
  pinnedBotChatIds: [],
  pinnedContactIds: [],
  pinnedGroupIds: []
}

function sanitizeSidebarPinsRecord(raw: unknown): SidebarPinsState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...EMPTY_SIDEBAR_PINS }
  }
  const record = raw as Record<string, unknown>
  return {
    pinnedBotIds: normalizePinnedIds(record.pinnedBotIds),
    pinnedBotChatIds: normalizePinnedIds(record.pinnedBotChatIds),
    pinnedContactIds: normalizePinnedIds(record.pinnedContactIds),
    pinnedGroupIds: normalizePinnedIds(record.pinnedGroupIds)
  }
}

export function readPersistedSidebarPins(): SidebarPinsState {
  try {
    const raw = globalThis.localStorage?.getItem(SIDEBAR_PINS_STORAGE_KEY)
    return raw ? sanitizeSidebarPinsRecord(JSON.parse(raw) as unknown) : { ...EMPTY_SIDEBAR_PINS }
  } catch {
    return { ...EMPTY_SIDEBAR_PINS }
  }
}

function writeLocalSidebarPins(pins: SidebarPinsState): void {
  try {
    globalThis.localStorage?.setItem(SIDEBAR_PINS_STORAGE_KEY, JSON.stringify(pins))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export function clearPersistedSidebarPins(): void {
  try {
    globalThis.localStorage?.removeItem(SIDEBAR_PINS_STORAGE_KEY)
  } catch {
    // Ignore storage unavailability.
  }
}

function syncSidebarPinsPatch(patch: Partial<Pick<PersistedUIState, SidebarPinKey>>): void {
  try {
    const uiSet = typeof window !== 'undefined' ? window.api?.ui?.set : undefined
    if (typeof uiSet === 'function') {
      void uiSet(patch).catch(() => undefined)
    }
  } catch {
    // Ignore when Electron preload bridge is unavailable.
  }
}

export function hydrateSidebarPins(
  ui: Partial<PersistedUIState>,
  current?: SidebarPinsState
): SidebarPinsState {
  const local = readPersistedSidebarPins()
  const resolve = (key: SidebarPinKey): readonly string[] => {
    const incoming = ui[key]
    if (incoming !== undefined) {
      return normalizePinnedIds(incoming)
    }
    const existing = current?.[key]
    return existing && existing.length > 0 ? existing : local[key]
  }
  const next: SidebarPinsState = {
    pinnedBotIds: resolve('pinnedBotIds'),
    pinnedBotChatIds: resolve('pinnedBotChatIds'),
    pinnedContactIds: resolve('pinnedContactIds'),
    pinnedGroupIds: resolve('pinnedGroupIds')
  }
  if (
    ui.pinnedBotIds !== undefined ||
    ui.pinnedBotChatIds !== undefined ||
    ui.pinnedContactIds !== undefined ||
    ui.pinnedGroupIds !== undefined
  ) {
    writeLocalSidebarPins(next)
  }
  return next
}

export function createUiSidebarPinActions(set: UISliceSet, get: UISliceGet): UISliceSidebarPins {
  const initial = readPersistedSidebarPins()

  const persistPinKey = (key: SidebarPinKey, nextList: readonly string[]): void => {
    const current = get()
    const snapshot: SidebarPinsState = {
      pinnedBotIds: current.pinnedBotIds,
      pinnedBotChatIds: current.pinnedBotChatIds,
      pinnedContactIds: current.pinnedContactIds,
      pinnedGroupIds: current.pinnedGroupIds,
      [key]: nextList
    }
    set({ [key]: nextList })
    writeLocalSidebarPins(snapshot)
    syncSidebarPinsPatch({ [key]: [...nextList] })
  }

  const toggleKey = (key: SidebarPinKey, id: string, aliasIds?: readonly string[]): void => {
    if (!id) {
      return
    }
    const nextList = togglePinnedId(get()[key], id, aliasIds)
    persistPinKey(key, nextList)
  }

  const removeKey = (key: SidebarPinKey, ids: readonly string[]): void => {
    const current = get()[key]
    const nextList = removePinnedIds(current, ids)
    if (nextList === current) {
      return
    }
    persistPinKey(key, nextList)
  }

  return {
    pinnedBotIds: initial.pinnedBotIds,
    pinnedBotChatIds: initial.pinnedBotChatIds,
    pinnedContactIds: initial.pinnedContactIds,
    pinnedGroupIds: initial.pinnedGroupIds,
    togglePinnedBot: (botId, aliasIds) => toggleKey('pinnedBotIds', botId, aliasIds),
    togglePinnedBotChat: (sessionId, aliasIds) =>
      toggleKey('pinnedBotChatIds', sessionId, aliasIds),
    togglePinnedContact: (contactId) => toggleKey('pinnedContactIds', contactId),
    togglePinnedGroup: (groupId, aliasIds) => toggleKey('pinnedGroupIds', groupId, aliasIds),
    // What is gone loses its star with its pin.
    removePinnedBot: (...ids) => {
      removeKey('pinnedBotIds', ids)
      get().removeSidebarStars(...ids.map((id) => sidebarStarKey('bot', id)))
    },
    removePinnedBotChat: (...ids) => removeKey('pinnedBotChatIds', ids),
    removePinnedContact: (...ids) => {
      removeKey('pinnedContactIds', ids)
      get().removeSidebarStars(...ids.map((id) => sidebarStarKey('person', id)))
    },
    removePinnedGroup: (...ids) => {
      removeKey('pinnedGroupIds', ids)
      get().removeSidebarStars(...ids.map((id) => sidebarStarKey('group', id)))
    }
  }
}
