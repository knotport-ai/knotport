// A start page message goes into the conversation as that conversation's own composer would send it,
// then the conversation opens as its sidebar row opens it.
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { botTarget } from '@/lib/bot-hosts'
import { openBotChat, openBotHomeTab } from '@/lib/bot-catalog'
import { sendStructuredAgentSessionMessage } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import type { StructuredAgentSessionSendRequest } from '@/components/native-chat/session/structured/delivery/structured-agent-session-send-slot'
import type { NativeChatComposerImageAttachment } from '@/components/native-chat/attachments/chips/native-chat-image-attachment'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'

/** False when the message was not taken, so the draft stays; a failed call rejects. */
export async function sendFromStartPage(
  bot: Bot,
  text: string,
  attachments: readonly NativeChatComposerImageAttachment[],
  request?: StructuredAgentSessionSendRequest
): Promise<boolean> {
  const sessionId = await openBotChat(bot)
  const local = bot.hostId === LOCAL_EXECUTION_HOST_ID
  const sent = sendStructuredAgentSessionMessage({
    sessionId,
    target: botTarget(bot),
    text,
    attachments: attachments.map(({ path, connectionId }) => ({
      path,
      previewUri: path,
      ...(connectionId ? { connectionId } : {})
    })),
    ...(request?.prepareAttachments ? { prepareAttachments: request.prepareAttachments } : {}),
    ...(local ? { delivery: 'queue-if-active' as const } : {}),
    ...(local && request?.skills?.length ? { skills: request.skills } : {})
  })
  if (!sent) {
    return false
  }
  void sent.outcome.then(request?.onSettled)
  void openBotHomeTab(bot)
    .then((opened) => {
      if (opened) {
        requestNativeChatComposerFocus(structuredAgentSessionTabId(sessionId))
      }
    })
    .catch((error: unknown) => toast.error(botErrorMessage(error)))
  return true
}
