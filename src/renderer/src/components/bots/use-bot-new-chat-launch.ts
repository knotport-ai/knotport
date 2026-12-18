import { useContext } from 'react'
import { SplitMenuContext } from '@/components/tab-bar/create-menu/split-menu-request'
import type { TabSplitTarget } from '@/store/slices/tabs/tabs-slice-contract'
import { placeMaterializedTab } from '@/runtime/workspace-layout/commands/tab-group-layout-owner-commands'
import { toast } from 'sonner'
import {
  captureNativeChatComposerFocusIntent,
  requestNativeChatComposerFocus
} from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { selectFocusedChatTab } from '@/lib/focused-chat-workers'
import { useAppStore } from '@/store'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import { useConfirmNewHomeChat } from './bot-home-chat-confirm'
import { botErrorMessage } from './bot-presentation'
import { startAndOpenBotChat } from './bot-session-open'
import {
  newWorkspaceHomeChat,
  resolveWorkspaceAction,
  startWorkspaceAgentSession,
  type ResolvedWorkspaceAction
} from './workspace-agent-target'

export type BotNewChatLaunch = {
  /** A side chat with the agent on `agent`. */
  startSideChat: (agent: BotAgent) => void
  /** A fresh Home Chat, once confirmed. */
  newHomeChat: () => Promise<void>
}

function openResolvedBotChat(
  start: () => Promise<string>,
  resolved: ResolvedWorkspaceAction,
  split?: TabSplitTarget
): void {
  const onError = (error: unknown): void => void toast.error(botErrorMessage(error))
  if (resolved.isOwnWorkspace) {
    startAndOpenBotChat(resolved.agent, start, onError, split)
    return
  }
  const focus = captureNativeChatComposerFocusIntent()
  void start()
    .then(async (sessionId) => {
      const openedTab = await activateAiVaultStructuredSession(
        { structuredSession: { workspaceId: resolved.workspaceId, sessionId } },
        undefined,
        resolved.activationTarget
      )
      if (!openedTab) {
        focus.cancel()
        return
      }
      const tab = selectFocusedChatTab(useAppStore.getState(), resolved.workspaceId)
      if (tab?.entityId === sessionId) {
        if (split) {
          placeMaterializedTab(resolved.workspaceId, tab.id, split)
        }
        requestNativeChatComposerFocus(tab.id, { revealDraft: true })
      }
    })
    .catch((error: unknown) => {
      focus.cancel()
      onError(error)
    })
}

/** Starts a side chat without subscribing to the Home-reset confirmation dialog context. */
export function useBotStartSideChat(bot: Bot, workspaceId?: string): (agent: BotAgent) => void {
  const split = useContext(SplitMenuContext)
  return (agent) => {
    const resolved = resolveWorkspaceAction(bot, workspaceId)
    openResolvedBotChat(
      () =>
        startWorkspaceAgentSession(
          resolved.agent,
          agent === bot.agent ? {} : { agent },
          resolved.workspaceId
        ),
      resolved,
      split
    )
  }
}

/** Starts chats from a workspace's + menu, whether picked from the list or the search. */
export function useBotNewChatLaunch(bot: Bot, workspaceId?: string): BotNewChatLaunch {
  const confirmNewHomeChat = useConfirmNewHomeChat()
  const startSideChat = useBotStartSideChat(bot, workspaceId)
  return {
    startSideChat,
    newHomeChat: async () => {
      const resolved = resolveWorkspaceAction(bot, workspaceId)
      if (await confirmNewHomeChat(resolved.agent)) {
        openResolvedBotChat(
          () => newWorkspaceHomeChat(resolved.agent, resolved.workspaceId),
          resolved
        )
      }
    }
  }
}
