import { useCallback, useState } from 'react'

type BotSidebarPaging = {
  showAllWorkspaces: boolean
  chatSteps: Readonly<Record<string, number>>
  /** The chats folded as older are listed. */
  showOlderChats: boolean
}

const initialPaging: BotSidebarPaging = {
  showAllWorkspaces: false,
  chatSteps: {},
  showOlderChats: false
}
const pagingByBot = new Map<string, BotSidebarPaging>()

export function pruneBotSidebarPaging(liveKeys: ReadonlySet<string>): void {
  for (const key of pagingByBot.keys()) {
    if (!liveKeys.has(key)) {
      pagingByBot.delete(key)
    }
  }
}

function remember(key: string, next: BotSidebarPaging): BotSidebarPaging {
  if (next.showAllWorkspaces || next.showOlderChats || Object.keys(next.chatSteps).length > 0) {
    pagingByBot.set(key, next)
  } else {
    pagingByBot.delete(key)
  }
  return next
}

/** Keep explicitly expanded pages when scrolling unmounts a bot row. Its setters keep their
 *  identity, so the memoized rows they reach don't re-render. */
export function useBotSidebarPaging(key: string) {
  const [paging, setPaging] = useState(() => pagingByBot.get(key) ?? initialPaging)
  const update = useCallback(
    (change: (current: BotSidebarPaging) => BotSidebarPaging) =>
      setPaging((current) => remember(key, change(current))),
    [key]
  )
  const toggleWorkspaces = useCallback(
    () => update((current) => ({ ...current, showAllWorkspaces: !current.showAllWorkspaces })),
    [update]
  )
  const toggleOlderChats = useCallback(
    () => update((current) => ({ ...current, showOlderChats: !current.showOlderChats })),
    [update]
  )
  const setChatSteps = useCallback(
    (chatId: string, count: number) =>
      update((current) => {
        const chatSteps = { ...current.chatSteps }
        if (count === 0) {
          delete chatSteps[chatId]
        } else {
          chatSteps[chatId] = count
        }
        return { ...current, chatSteps }
      }),
    [update]
  )
  return { ...paging, toggleWorkspaces, toggleOlderChats, setChatSteps }
}
