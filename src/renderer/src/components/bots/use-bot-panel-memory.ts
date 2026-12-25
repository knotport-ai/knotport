// A bot's page opens with its panel showing until the owner closes it there; Knotport then remembers, per bot.
// Leaving bots puts back how the panel was before, so other workspaces keep their own choice.
import { useCallback, useEffect, useRef } from 'react'
import { useAppStore } from '@/store'
import { selectFocusedChatTab } from '@/lib/focused-chat-workers'
import { useListening } from '../listening/listening-store'
import { usePublishedBotsNeedsYou } from './bot-needs-you-published'
import { useBotForWorkspace } from './bot-workspace'
import { createBotStoredRecord } from './bot-stored-record'
import { useResetOtherBotConnectorPage } from './bot-connector-page'

export type BotPanelView = 'items' | 'goals'

const panelViews = createBotStoredRecord<BotPanelView>(
  'knotport.bots.panelView',
  (value): value is BotPanelView => value === 'items' || value === 'goals'
)

/** Which of the panel's two lists this bot was left on; Items until its owner picks Goals. */
export function useBotPanelView(botId: string): [BotPanelView, (view: BotPanelView) => void] {
  const view = panelViews.useValue(botId) ?? 'items'
  return [view, useCallback((next) => panelViews.write(botId, next), [botId])]
}

export function showBotPanelView(botId: string, view: BotPanelView): void {
  panelViews.write(botId, view)
}

const CLOSED_KEY = 'knotport.bots.panelClosed'

function readClosed(): Set<string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(CLOSED_KEY) ?? '[]')
    return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function rememberClosed(botId: string, closed: boolean): void {
  const ids = readClosed()
  if (ids.has(botId) === closed) {
    return
  }
  if (closed) {
    ids.add(botId)
  } else {
    ids.delete(botId)
  }
  try {
    window.localStorage.setItem(CLOSED_KEY, JSON.stringify([...ids]))
  } catch {}
}

/** What the panel showed at one commit: the bot page (if any), open or closed, and the sidebar's last route request. */
export type BotPanelFrame = { botId: string | null; open: boolean; routeRequestId: number }

export type BotPanelStep = {
  /** Open or close the panel. */
  open?: boolean
  /** Remember the owner opened or closed this bot's panel. */
  remember?: { botId: string; closed: boolean }
  /** How the panel was before a bot's page took it over; null outside bots. */
  beforeBots: boolean | null
}

/**
 * Entering a bot's page applies its remembered panel; leaving bots puts back the panel from before.
 * A sidebar request made with the navigation (an Up next reveal, say) wins over both.
 */
export function botPanelStep(
  previous: BotPanelFrame,
  current: BotPanelFrame,
  beforeBots: boolean | null,
  closedBots: ReadonlySet<string>
): BotPanelStep {
  const requested =
    current.routeRequestId !== previous.routeRequestId || current.open !== previous.open
  if (current.botId !== previous.botId) {
    if (current.botId) {
      const before = beforeBots ?? previous.open
      const wanted = !closedBots.has(current.botId)
      return requested || wanted === current.open
        ? { beforeBots: before }
        : { open: wanted, beforeBots: before }
    }
    return requested || beforeBots === null || beforeBots === current.open
      ? { beforeBots: null }
      : { open: beforeBots, beforeBots: null }
  }
  // The owner's own toggle is remembered; a reveal that opens the panel decides nothing for next time.
  return current.botId &&
    current.open !== previous.open &&
    current.routeRequestId === previous.routeRequestId
    ? { remember: { botId: current.botId, closed: !current.open }, beforeBots }
    : { beforeBots }
}

export function useBotPanelMemory(): void {
  const bot = useBotForWorkspace(
    useAppStore((s) => (s.activeView === 'terminal' ? s.activeWorktreeId : null))
  )
  useResetOtherBotConnectorPage(bot)
  const botId = bot?.id ?? null
  const open = useAppStore((s) => s.rightSidebarOpen)
  const routeRequestId = useAppStore((s) => s.rightSidebarRouteRequestId)
  const chatId = useAppStore((s) => selectFocusedChatTab(s, s.activeWorktreeId)?.entityId)
  const listeningId = useListening((s) =>
    bot?.hostId === 'local' && chatId && s.threads[chatId]?.session.bot.id === botId ? chatId : null
  )
  const needsYou = usePublishedBotsNeedsYou(listeningId && bot ? [bot] : [])
  const listeningPanel = useRef<{ id: string; previous: boolean } | null>(null)
  const last = useRef<BotPanelFrame>({ botId: null, open, routeRequestId })
  const beforeBots = useRef<boolean | null>(null)

  // Why an effect: the panel follows navigation, which arrives from many places outside this hook.
  useEffect(() => {
    const current = { botId, open, routeRequestId }
    const step = botPanelStep(last.current, current, beforeBots.current, readClosed())
    // Listening starts quiet without changing the owner's Home Chat preference.
    const prior = listeningPanel.current
    const sameBot = last.current.botId === botId
    const routed = last.current.routeRequestId !== routeRequestId
    if (listeningId) {
      if (prior?.id !== listeningId) {
        listeningPanel.current = {
          id: listeningId,
          previous: sameBot && prior ? prior.previous : (step.open ?? open)
        }
        if (!routed && !needsYou) {
          step.open = false
        }
      }
    } else if (prior) {
      listeningPanel.current = null
      if (sameBot && !routed) {
        step.open = prior.previous
      }
    }
    last.current = { ...current, open: step.open ?? open }
    beforeBots.current = step.beforeBots
    if (step.remember && !listeningId && !prior) {
      rememberClosed(step.remember.botId, step.remember.closed)
    }
    if (step.open !== undefined && step.open !== open) {
      useAppStore.getState().setRightSidebarOpen(step.open)
    }
  }, [botId, open, routeRequestId, listeningId, needsYou])
}
