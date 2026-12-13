import { useEffect, useLayoutEffect } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import {
  botLinkTargetsSession,
  consumeBotLinkItem,
  dismissBotSidebarTask,
  useBotLinkItemTarget
} from '@/lib/agent-session/open/bot-link-item-target'
import type { HistoryJumpResult, NativeChatHistoryJumpTarget } from './use-native-chat-history-jump'

/** Opens the message a bot link names once this chat is shown and read: its row, or the live end
 *  when the link names none. */
export function useNativeChatBotLinkJump({
  isVisible,
  ready,
  sessionId,
  startHistoryJump,
  beginNavigation,
  cancelRailJump,
  releaseHistory,
  scrollToBottom
}: {
  isVisible: boolean
  ready: boolean
  sessionId: string | null
  startHistoryJump: (
    target: NativeChatHistoryJumpTarget,
    settled?: (result: HistoryJumpResult) => void
  ) => void
  beginNavigation: () => void
  cancelRailJump: () => void
  releaseHistory: () => void
  scrollToBottom: () => void
}): void {
  const linkTarget = useBotLinkItemTarget((state) =>
    isVisible &&
    ready &&
    state.target &&
    botLinkTargetsSession(state.target, sessionId ?? undefined)
      ? state.target
      : null
  )
  // Drop a prior fold before the landing effect sees rows that drew with this link.
  useLayoutEffect(() => {
    if (linkTarget) {
      cancelRailJump()
    }
  }, [cancelRailJump, linkTarget])
  useEffect(() => {
    if (linkTarget) {
      beginNavigation()
      const destination: NativeChatHistoryJumpTarget | null = linkTarget.botItemUid
        ? { kind: 'bot-item', uid: linkTarget.botItemUid }
        : linkTarget.itemId
          ? { kind: 'item', id: linkTarget.itemId }
          : null
      if (!destination) {
        consumeBotLinkItem(linkTarget)
        scrollToBottom()
        return
      }
      startHistoryJump(destination, (result) => {
        if (useBotLinkItemTarget.getState().target !== linkTarget) {
          return
        }
        consumeBotLinkItem(linkTarget)
        if (result === 'missing' || result === 'failed') {
          releaseHistory()
          if (destination.kind === 'bot-item') {
            dismissBotSidebarTask(linkTarget)
            toast.info(
              translate(
                'bots.items.chat.noteMissing',
                "Couldn't find this item in the conversation."
              )
            )
            return
          }
          scrollToBottom()
          toast.info(translate('nativeChat.linkedMessageMissing', "Couldn't find that message."))
        }
      })
    }
  }, [linkTarget, startHistoryJump, beginNavigation, releaseHistory, scrollToBottom])
}
