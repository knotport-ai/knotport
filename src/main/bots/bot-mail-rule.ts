import { AGENT_MAIL_NOTE } from '../../shared/orchestration/mailbox/agent-status-rule'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'

/** Only receipts for versions that include the full agent mail rule can omit the note. */
export const BOT_RULES_VERSION = 'bot-v3'

/** Check at handover, since the chat may have changed providers while mail was queued. */
export function withoutHeldMailRule(
  message: AgentJournalMessageItem,
  held?: string | null,
  launched?: string
): AgentJournalMessageItem {
  const first = message.blocks[0]
  if (
    message.from?.orchestration?.message !== 'mail-notice' ||
    !held?.startsWith(`${BOT_RULES_VERSION}:`) ||
    held !== launched ||
    first?.type !== 'text' ||
    !first.text.endsWith(AGENT_MAIL_NOTE)
  ) {
    return message
  }
  return {
    ...message,
    blocks: [
      { ...first, text: first.text.slice(0, -AGENT_MAIL_NOTE.length) },
      ...message.blocks.slice(1)
    ]
  }
}
