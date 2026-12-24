import { useEffect } from 'react'
import { create } from 'zustand'
import {
  botPreviewSignal,
  type BotPreviewFacts,
  type BotPreviewSignal
} from '../../../../../shared/bots/bot-collapsed-preview'
import { botSidebarEntryKey } from '@/components/bots/bot-sidebar-entry-keys'
import type { Bot } from '../../../../../shared/bot-types'

/** What each bot is doing, worked out once by the Bots page and read by the switcher's dot and the favorites. */
export const useSidebarBotSignals = create<{ signals: ReadonlyMap<string, BotPreviewSignal> }>(
  () => ({ signals: new Map() })
)

export function selectAnyBotNeedsYou(state: {
  signals: ReadonlyMap<string, BotPreviewSignal>
}): boolean {
  return [...state.signals.values()].includes('attention')
}

export function selectAnyBotUnread(state: {
  signals: ReadonlyMap<string, BotPreviewSignal>
}): boolean {
  return [...state.signals.values()].includes('unread')
}

export function usePublishSidebarBotSignals(
  facts: readonly (BotPreviewFacts & { bot: Bot })[]
): void {
  useEffect(() => {
    const signals = new Map(
      facts.map((fact) => [botSidebarEntryKey(fact.bot), botPreviewSignal(fact)] as const)
    )
    const previous = useSidebarBotSignals.getState().signals
    const same =
      previous.size === signals.size &&
      [...signals].every(([key, signal]) => previous.get(key) === signal)
    if (!same) {
      useSidebarBotSignals.setState({ signals })
    }
  }, [facts])
}
