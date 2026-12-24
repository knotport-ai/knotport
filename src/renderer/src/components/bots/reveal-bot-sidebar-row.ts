import type React from 'react'
import { useAppStore } from '@/store'
import {
  BOTS_GROUP_KEY,
  GROUPS_GROUP_KEY,
  getLineageGroupKey,
  getWorktreeLineageGroupKey
} from '../../../../shared/sidebar-list/sections/group-keys'
import { readBotsEnabled } from '@/lib/bot-catalog'
import { botSidebarVirtualScrollers } from './bot-sidebar-virtual-scroll'
import { botSidebarHostShown } from '../../../../shared/bots/bot-sidebar-host-filter'
import { isSharedBotHost } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { SidebarBotsRevealTarget } from '../../../../shared/sidebar-list/sidebar-reveal-target'
import { wantedDepth } from './bots-sidebar-reveal-dom'
import type { SidebarPage } from '../../../../shared/sidebar-list/sidebar-pages'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

type RevealableEntry = { kind: 'bot' | 'group'; paused: boolean; hostId: ExecutionHostId }

/** The key that names the list with rows of this kind. */
export function botSidebarSectionKey(kind: 'bot' | 'group'): string {
  return kind === 'group' ? GROUPS_GROUP_KEY : BOTS_GROUP_KEY
}

function botSidebarPage(kind: 'bot' | 'group'): SidebarPage {
  return kind === 'group' ? 'groups' : 'bots'
}

/** Turns to the row's page and opens the rows it sits under. */
export function unfoldBotsSidebarPath(
  kind: 'bot' | 'group',
  target: SidebarBotsRevealTarget,
  homeId: string | undefined
): void {
  const store = useAppStore.getState()
  store.setSidebarPage(botSidebarPage(kind))
  const keys: string[] = []
  const depth = wantedDepth(target)
  if (depth > 1 && homeId) {
    keys.push(getLineageGroupKey(folderWorkspaceKey(homeId)))
  }
  if (depth === 3) {
    keys.push(...(target.worker?.ancestors ?? []).map(getWorktreeLineageGroupKey))
  }
  for (const key of keys) {
    if (store.collapsedGroups.has(key)) {
      store.toggleCollapsedGroup(key)
    }
  }
}

const READY_DEADLINE_MS = 500

// One owner for "show a Bots or Groups row": the sidebar search (focuses the row's name) and Cmd+K (never moves focus).

// The lists' own padding (py-1): a revealed row keeps it, so its rounded highlight is never cut.
const LIST_INSET_PX = 4

/** Scrolls only the bot list, never its overflow-hidden ancestors, so the sidebar shell can't shift. */
function scrollListToRow(list: HTMLElement, row: HTMLElement): void {
  const listBox = list.getBoundingClientRect()
  const rowBox = row.getBoundingClientRect()
  const top = listBox.top + LIST_INSET_PX
  const bottom = listBox.bottom - LIST_INSET_PX
  if (rowBox.top < top) {
    list.scrollTop -= top - rowBox.top
  } else if (rowBox.bottom > bottom) {
    list.scrollTop += rowBox.bottom - bottom
  }
}

/** A list's click handler: a row clicked while part of it is scrolled out comes fully into view. */
export function keepClickedRowWhole(event: React.MouseEvent<HTMLElement>): void {
  const row =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-worktree-card-surface]')
      : null
  if (row && event.currentTarget.contains(row)) {
    scrollListToRow(event.currentTarget, row)
  }
}

function findListedRow(
  sidebarKey: string,
  getList: () => HTMLElement | null
): { list: HTMLElement; row: HTMLElement } | null {
  const list = getList()
  const row = list?.querySelector<HTMLElement>(
    `[data-bot-sidebar-entry="${CSS.escape(sidebarKey)}"]`
  )
  return list && row ? { list, row } : null
}

/**
 * Turns to the row's page, then scrolls the entry's row into the list's view.
 * Checks `isCurrent` before turning and before scrolling or focusing. Returns a cancel.
 */
export function revealBotSidebarRow({
  sidebarKey,
  kind,
  isCurrent,
  focusName,
  defer = true,
  getList = () =>
    document.querySelector<HTMLElement>(`[data-bot-sidebar-list="${botSidebarSectionKey(kind)}"]`)
}: {
  /** `botSidebarEntryKey`: the row's `data-bot-sidebar-entry`, host-qualified. */
  sidebarKey: string
  kind: 'bot' | 'group'
  isCurrent: () => boolean
  focusName: boolean
  /** Sidebar search has already committed its list with flushSync. */
  defer?: boolean
  /** The scrolling list; read at the frame, after the unfold has mounted it. */
  getList?: () => HTMLElement | null
}): () => void {
  let frame: number | null = null
  let cancelled = false
  const cancel = (): void => {
    cancelled = true
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }
  if (!isCurrent()) {
    return cancel
  }
  useAppStore.getState().setSidebarPage(botSidebarPage(kind))
  let retries = defer ? 1 : 0
  let seekDeadline: number | null = null
  const step = (): void => {
    frame = null
    if (cancelled || !isCurrent()) {
      return
    }
    const found = findListedRow(sidebarKey, getList)
    if (!found) {
      const list = getList()
      if (seekDeadline === null && list && botSidebarVirtualScrollers.get(list)?.(sidebarKey)) {
        seekDeadline = performance.now() + READY_DEADLINE_MS
      }
      if (seekDeadline === null ? retries-- > 0 : performance.now() < seekDeadline) {
        frame = requestAnimationFrame(step)
      }
      return
    }
    const card = found.row.querySelector<HTMLElement>('[data-worktree-card-surface]')
    scrollListToRow(found.list, card ?? found.row)
    if (focusName) {
      found.row
        .querySelector<HTMLElement>('[data-worktree-title-inline-rename]')
        ?.focus({ preventScroll: true })
    }
  }
  if (defer) {
    frame = requestAnimationFrame(step)
  } else {
    step()
  }
  return cancel
}

/**
 * Whether Cmd+K may reveal this entry: the sidebar shows its page, and the entry is listed under the current
 * view options. When false, nothing changes.
 */
export function canRevealBotSidebarEntry(entry: RevealableEntry): boolean {
  const state = useAppStore.getState()
  return (
    state.sidebarOpen &&
    state.sidebarPage === botSidebarPage(entry.kind) &&
    (state.sidebarBody ?? 'workspaces') !== 'agents' &&
    readBotsEnabled() &&
    !(entry.kind === 'bot' && entry.paused && state.botSidebarView.hidePausedBots) &&
    !(
      entry.kind === 'bot' &&
      state.botSidebarView.hideSharedBots &&
      isSharedBotHost(entry.hostId)
    ) &&
    botSidebarHostShown(entry.hostId, state.botsVisibleHostIds, isSharedBotHost)
  )
}

// A palette selection made, or a palette opened, after a bot's open began supersedes its reveal.
let paletteSelectionGeneration = 0

export function advanceBotPaletteGeneration(): number {
  paletteSelectionGeneration += 1
  return paletteSelectionGeneration
}

export function currentBotPaletteGeneration(): number {
  return paletteSelectionGeneration
}

/** Focus sits inside the opened tab's own pane (its chat, room or terminal), not just its workspace. */
function destinationTabHasFocus(tabId: string): boolean {
  const active = document.activeElement
  if (!(active instanceof Element)) {
    return false
  }
  const id = CSS.escape(tabId)
  return (
    active.closest(
      `[data-structured-agent-session-overlay-tab-id="${id}"], [data-room-overlay-tab-id="${id}"], [data-terminal-tab-id="${id}"]`
    ) !== null
  )
}

/**
 * Cmd+K's reveal: once the opened tab has committed and holds focus, scrolls to an already-unfolded row,
 * never moving focus. Every step re-checks, live: no newer palette opening or selection, still within the
 * deadline, focus still in that tab, and the entry still listed under the current view options.
 */
export function revealBotSidebarRowAfterOpen({
  sidebarKey,
  readEntry,
  generation,
  destinationTabId
}: {
  sidebarKey: string
  /** The entry as it is now: null once removed. */
  readEntry: () => RevealableEntry | null
  generation: number
  /** The tab the open showed: the bot's chat, the group's room, or the home's active tab. */
  destinationTabId: string
}): void {
  const deadline = performance.now() + READY_DEADLINE_MS
  const live = (): boolean =>
    generation === currentBotPaletteGeneration() && performance.now() < deadline
  const eligible = (): boolean => {
    const entry = readEntry()
    return entry !== null && canRevealBotSidebarEntry(entry)
  }
  const wait = (): void => {
    if (!live()) {
      return
    }
    if (!destinationTabHasFocus(destinationTabId)) {
      requestAnimationFrame(wait)
      return
    }
    const entry = readEntry()
    if (!entry) {
      return
    }
    revealBotSidebarRow({
      sidebarKey,
      kind: entry.kind,
      // Checked right before the unfold and in each deferred frame: nothing changes once any fails.
      isCurrent: () => live() && destinationTabHasFocus(destinationTabId) && eligible(),
      focusName: false
    })
  }
  requestAnimationFrame(wait)
}
