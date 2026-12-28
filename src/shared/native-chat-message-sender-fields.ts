import type { AgentJournalRenderItem } from './agent-session/journal/agent-session-journal-types'
import { readAgentMessageSource } from './agent-session/journal/agent-session-message-source'
import { personTypistOf } from './agent-session/journal/agent-journal-typed-by'
import { agentMessageNonPersonOrigin } from './agent-session/requests/agent-turn-initiator'
import { readConnectorMessageAsker } from './connector-message-asker'
import { readTookOverNotice } from './native-chat/took-over-notice'
import type { NativeChatMessage } from './native-chat/native-chat-types'
import { readAutomationRunMessage } from './automations/automation-run-message'
import { readBotItemOwner } from './bots/bot-item-owner'

/** Who sent a user-role message: another agent (`from`), someone Knotport delivered for through a
 *  connector (`asker`), a bot automation's run (`automationRun`), or a person on a paired computer
 *  (`typist`, drawn only when not the viewer). Each is read from a host of any version, and only
 *  beside its origin; `nonPersonOrigin` keeps that no person wrote one that names none of them. */
export function nativeChatMessageSenderFields(
  body: AgentJournalRenderItem['body'],
  role: NativeChatMessage['role']
): Pick<
  NativeChatMessage,
  | 'from'
  | 'asker'
  | 'typist'
  | 'itemOwner'
  | 'knotportNotice'
  | 'tookOver'
  | 'automationRun'
  | 'nonPersonOrigin'
> {
  if (body.kind !== 'message' || role !== 'user') {
    return {}
  }
  // A malformed run draws as the message it always was.
  const automationRun =
    body.origin === 'automation-run' ? readAutomationRunMessage(body.automationRun) : undefined
  if (automationRun) {
    return { automationRun }
  }
  if (body.origin === 'bot-created' || body.origin === 'card-answer') {
    return { knotportNotice: body.origin }
  }
  if (body.origin === 'took-over') {
    const tookOver = readTookOverNotice(body.tookOver)
    return { knotportNotice: 'took-over', ...(tookOver ? { tookOver } : {}) }
  }
  const from = readAgentMessageSource(body.from)
  const asker = body.origin === 'connector' ? readConnectorMessageAsker(body.asker) : undefined
  const typist = from || asker ? undefined : personTypistOf(body.typedBy)
  const itemOwner = from || asker ? undefined : (readBotItemOwner(body.itemOwner) ?? undefined)
  // A sender this build cannot read was still another agent.
  const nonPersonOrigin = from
    ? undefined
    : (agentMessageNonPersonOrigin(body) ?? (body.from ? 'agent' : undefined))
  return {
    ...(nonPersonOrigin ? { nonPersonOrigin } : {}),
    ...(from ? { from } : {}),
    ...(asker ? { asker } : {}),
    ...(typist ? { typist } : {}),
    ...(itemOwner ? { itemOwner } : {})
  }
}
