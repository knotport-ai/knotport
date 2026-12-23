import { useEffect } from 'react'
import { create } from 'zustand'
import type { SidebarBotsRevealTarget } from '../../../../shared/sidebar-list/sidebar-reveal-target'

/** The unread bot chat the Chats icon just opened, its path already unfolded, until the Bots section takes
 *  it to show its row. A store, not an event: the click that asks may be what mounts the section. */
export const useUnreadBotChatReveal = create<{ target: SidebarBotsRevealTarget | null }>()(() => ({
  target: null
}))

export function useTakeUnreadBotChatReveal(
  enabled: boolean,
  reveal: (target: SidebarBotsRevealTarget) => void
): void {
  const target = useUnreadBotChatReveal((s) => (enabled ? s.target : null))
  useEffect(() => {
    if (target) {
      useUnreadBotChatReveal.setState({ target: null })
      reveal(target)
    }
  }, [target, reveal])
}
