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
  resolved: ResolvedWorkspaceAction
): void {
  const onError = (error: unknown): void => void toast.error(botErrorMessage(error))
  if (resolved.isOwnWorkspace) {
    startAndOpenBotChat(resolved.agent, start, onError)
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
  return (agent) => {
    const resolved = resolveWorkspaceAction(bot, workspaceId)
    openResolvedBotChat(
      () =>
        startWorkspaceAgentSession(
          resolved.agent,
          agent === bot.agent ? {} : { agent },
          resolved.workspaceId
        ),
      resolved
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
