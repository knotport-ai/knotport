const FOCUSED_PANE_FLASH_CLASS = 'pane-focus-rim-flash'
export const FOCUSED_PANE_FLASH_MS = 1_500

const flashTimersByPane = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

export function flashFocusedPaneRim(paneElement: HTMLElement): void {
  const existingTimer = flashTimersByPane.get(paneElement)
  if (existingTimer) {
    clearTimeout(existingTimer)
  }

  // Remove then add to restart an in-progress rim animation on repeated clicks.
  paneElement.classList.remove(FOCUSED_PANE_FLASH_CLASS)
  void paneElement.offsetWidth
  paneElement.classList.add(FOCUSED_PANE_FLASH_CLASS)

  const timer = setTimeout(() => {
    paneElement.classList.remove(FOCUSED_PANE_FLASH_CLASS)
    flashTimersByPane.delete(paneElement)
  }, FOCUSED_PANE_FLASH_MS)
  flashTimersByPane.set(paneElement, timer)
}

// Covers a pane revealed after a settings write and a lazily loaded layer, not a later visit.
const PENDING_PANE_FLASH_MS = 2_000

function isPaneVisible(pane: HTMLElement | null): pane is HTMLElement {
  if (!pane) {
    return false
  }
  return typeof pane.checkVisibility === 'function' ? pane.checkVisibility() : pane.isConnected
}

function createPendingPaneFlash(
  selectorForId: (id: string) => string,
  targetForHost: (host: HTMLElement) => HTMLElement = (host) => host,
  requireVisibleOnTake = false
): {
  flash: (id: string) => void
  takePending: (id: string, pane: HTMLElement) => void
} {
  let pending: { id: string; cancel: () => void } | null = null

  const flash = (id: string): void => {
    pending?.cancel()
    const pane = Array.from(document.querySelectorAll<HTMLElement>(selectorForId(id))).find(
      isPaneVisible
    )
    if (pane) {
      flashFocusedPaneRim(targetForHost(pane))
      return
    }
    const cancel = (): void => {
      if (pending !== entry) {
        return
      }
      pending = null
      clearTimeout(timer)
      document.removeEventListener('pointerdown', cancel, true)
    }
    const entry = { id, cancel }
    const timer = setTimeout(cancel, PENDING_PANE_FLASH_MS)
    document.addEventListener('pointerdown', cancel, true)
    pending = entry
  }

  const takePending = (id: string, pane: HTMLElement): void => {
    if (pending?.id !== id || (requireVisibleOnTake && !isPaneVisible(pane))) {
      return
    }
    pending.cancel()
    flashFocusedPaneRim(targetForHost(pane))
  }

  return { flash, takePending }
}

function chatFlashTarget(host: HTMLElement): HTMLElement {
  return host.querySelector<HTMLElement>('[data-pane-card]') ?? host
}

const chatPaneFlash = createPendingPaneFlash((tabId) => {
  const escaped = CSS.escape(tabId)
  return `[data-structured-agent-session-overlay-tab-id="${escaped}"], [data-room-overlay-tab-id="${escaped}"]`
}, chatFlashTarget)

/** Flashes a chat or room tab's pane with the same rim a terminal pane gets: now if it shows, else
 *  when it next shows, unless you click elsewhere first or it takes too long. */
export const flashChatPaneRim = chatPaneFlash.flash

/** A chat or room pane that just showed takes the flash asked for before it could show. */
export const takePendingChatPaneFlash = chatPaneFlash.takePending

/** Stable pane key for a People DM / Group conversation's associated sub-chat pane. */
export function associatedConversationPaneKey(associatedTabId: string): string {
  return `associated:${associatedTabId}`
}

const conversationPaneFlash = createPendingPaneFlash(
  (paneKey) => `[data-conversation-pane-key="${CSS.escape(paneKey)}"]`,
  chatFlashTarget,
  true
)

/** Flashes a People DM, Group chat, or associated conversation pane's rim now if shown, else when it mounts/shows. */
export const flashConversationPaneRim = conversationPaneFlash.flash

/** Consumes a pending conversation pane flash once the matching pane card is visible. */
export const takePendingConversationPaneFlash = conversationPaneFlash.takePending

/** Flashes an already-open workbench tab's visible pane (terminal, chat overlay, or active pane card). */
export function flashWorkbenchTabPaneRim(tabId: string | null): void {
  if (tabId) {
    const escaped = CSS.escape(tabId)
    const target = Array.from(
      document.querySelectorAll<HTMLElement>(
        `[data-terminal-tab-id="${escaped}"], [data-structured-agent-session-overlay-tab-id="${escaped}"], [data-room-overlay-tab-id="${escaped}"]`
      )
    ).find(isPaneVisible)
    if (target) {
      flashFocusedPaneRim(chatFlashTarget(target))
      return
    }
  }
  const activeCard = Array.from(
    document.querySelectorAll<HTMLElement>('[data-pane-card][data-active-pane]')
  ).find(isPaneVisible)
  if (activeCard) {
    flashFocusedPaneRim(activeCard)
  }
}

const botItemPaneFlash = createPendingPaneFlash(
  (uid) => `[data-bot-item-pane-uid="${CSS.escape(uid)}"]`,
  undefined,
  true
)

/** Flashes an item detail pane's rim now if shown, else when it mounts/shows. */
export const flashBotItemPaneRim = botItemPaneFlash.flash

/** Consumes a pending item pane flash once the matching item view is shown. */
export const takePendingBotItemPaneFlash = botItemPaneFlash.takePending
