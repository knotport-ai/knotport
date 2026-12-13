import { create } from 'zustand'

export type BotLinkItemTarget = { sessionId: string; itemId: string }
/** Without an item: the chat's newest output. */
export type BotLinkTarget = {
  sessionId: string
  liveSessionId?: string
  itemId?: string
  botItemUid?: string
}
type SidebarTaskTarget = BotLinkTarget & { botItemUid: string }

export function botLinkTargetsSession(target: BotLinkTarget, sessionId?: string): boolean {
  return (
    sessionId !== undefined &&
    (target.sessionId === sessionId || target.liveSessionId === sessionId)
  )
}

/** Scroll once; the selected pending prompt stays selected until it resolves. */
export const useBotLinkItemTarget = create<{
  target: BotLinkTarget | null
  prompt: BotLinkItemTarget | null
  revealedTask: SidebarTaskTarget | null
}>()(() => ({ target: null, prompt: null, revealedTask: null }))

export function targetBotLinkItem(sessionId: string, itemId?: string): void {
  const target = itemId ? { sessionId, itemId } : null
  useBotLinkItemTarget.setState({ target, prompt: target, revealedTask: null })
}

export function targetBotSidebarTask(
  sessionId: string,
  botItemUid: string,
  liveSessionId?: string
): SidebarTaskTarget {
  const target = { sessionId, liveSessionId, botItemUid }
  useBotLinkItemTarget.setState({ target, prompt: null, revealedTask: target })
  return target
}

export function useRevealedBotItemUid(sessionId?: string): string | null {
  return useBotLinkItemTarget(({ revealedTask }) =>
    revealedTask && botLinkTargetsSession(revealedTask, sessionId) ? revealedTask.botItemUid : null
  )
}

export function dismissBotSidebarTask(target: BotLinkTarget): void {
  if (useBotLinkItemTarget.getState().revealedTask === target) {
    useBotLinkItemTarget.setState({ revealedTask: null })
  }
}

/** Back to the chat's newest output, keeping any selected prompt. */
export function targetBotChatLatest(sessionId: string): void {
  useBotLinkItemTarget.setState({ target: { sessionId }, revealedTask: null })
}

export function consumeBotLinkItem(target: BotLinkTarget): void {
  if (useBotLinkItemTarget.getState().target === target) {
    useBotLinkItemTarget.setState({ target: null })
  }
}

export function useBotLinkPrompt<T extends { itemId: string }>(
  sessionId: string,
  prompts: readonly T[]
): T | null {
  const target = useBotLinkItemTarget((state) => state.prompt)
  return (
    (target?.sessionId === sessionId
      ? prompts.find((item) => item.itemId === target.itemId)
      : null) ??
    prompts[0] ??
    null
  )
}
