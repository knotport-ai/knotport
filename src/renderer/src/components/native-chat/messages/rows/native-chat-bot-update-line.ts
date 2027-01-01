// One background update as a fold row says it: who sent it and its first line ("Quill: Copy pass
// done"). Read from the row alone, so a fold row never mounts its members to word them.
import type { Translate } from '@/i18n/use-translate'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { agentMessagePrimarySender } from '../../../../../../shared/agent-session/view/messages/agent-message-presentation'
import { agentMessageTranscriptText } from '../../../../../../shared/agent-session/view/messages/agent-message-display-text'
import { agentMessagePreviewLine } from '../../../../../../shared/agent-session/view/messages/agent-message-preview-line'
import {
  nativeChatBotCardOf,
  nativeChatBotMessageCardOf,
  type NativeChatBlockBotCard
} from '../../../../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { botItemNoteItems } from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-update'
import {
  BOT_CONTEXT_NOTE_COPY,
  type BotContextNote
} from '../../../../../../shared/bots/bot-context-note'
import type { BotRequestCard } from '../../../../../../shared/bots/bot-request-card'
import {
  BOT_REQUEST_CARD_COPY,
  sentRequestHeading
} from '../../../../../../shared/bots/bot-request-card-view'
import { botItemStatusName } from '../../../../../../shared/bots/bot-item-status-name'
import { nativeChatNoticeBlock } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { nativeChatSubagentGroupHeader } from '../../../../../../shared/native-chat/transcript/subagents/native-chat-subagent-group-header'
import { sayNativeChatSubagentGroupWith } from '../../subagents/native-chat-subagent-group-words-text'
import {
  nativeChatRosterRowAgents,
  nativeChatSubagentHeadOf
} from '../../subagents/native-chat-subagent-update'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'

export type NativeChatBotUpdateLine = {
  /** Who it is from: an agent's name or an automation's; null when nothing names one. */
  sender: string | null
  line: string
}

function firstLine(text: string): string {
  return agentMessagePreviewLine(text).line
}

function cardLine(kind: string, t: Translate): string {
  switch (kind) {
    case 'memoryUpdated':
      return t('components.native-chat.botFold.memoryUpdated', 'Memory updated')
    case 'toolAdded':
      return t('components.native-chat.botFold.toolAdded', 'Tool added')
    case 'importDone':
      return t('components.native-chat.botFold.importDone', 'Import finished')
    default:
      return ''
  }
}

/** What went to whom, headed as the request's own row is ("Asked Quill · Copy pass"). */
function requestLine(
  { purpose, subject }: Pick<BotRequestCard, 'purpose' | 'subject'>,
  recipient: string,
  t: Translate
): string {
  const heading =
    sentRequestHeading(purpose) === 'asked'
      ? t('components.native-chat.botRequest.asked', BOT_REQUEST_CARD_COPY.asked)
      : t('components.native-chat.botRequest.handedTo', BOT_REQUEST_CARD_COPY.handedTo)
  return firstLine([`${heading} ${recipient}`, subject].filter(Boolean).join(' · '))
}

function noticeCardLine(card: NativeChatBlockBotCard, t: Translate): string {
  if (card.kind === 'botRequest') {
    return requestLine(card.value, card.value.toBotName, t)
  }
  return card.kind === 'sentSessionRequest'
    ? requestLine(card.value, card.value.recipient, t)
    : cardLine(card.kind, t)
}

function contextLine(note: BotContextNote, t: Translate): string {
  return note.changed
    .map((change) =>
      change === 'soul'
        ? t('components.native-chat.botContext.soul', BOT_CONTEXT_NOTE_COPY.soul)
        : t('components.native-chat.botContext.memory', BOT_CONTEXT_NOTE_COPY.memory)
    )
    .join(' · ')
}

const lines = new WeakMap<NativeChatMessage, Map<Translate, NativeChatBotUpdateLine>>()

function deriveLine(message: NativeChatMessage, t: Translate): NativeChatBotUpdateLine {
  const head = nativeChatSubagentHeadOf(message)
  if (head) {
    return {
      sender: null,
      line: head.entry?.label ?? t('components.native-chat.subagents.unnamed', 'Subagent')
    }
  }
  if (message.answeredAsks) {
    return {
      sender: null,
      line: t('components.native-chat.botFold.answered', 'Answered {{question}}', {
        question: message.answeredAsks.map(({ question }) => question).join(' · ')
      })
    }
  }
  if (message.from) {
    const text = agentMessageTranscriptText(message.blocks, message.from, message.shortened)
    return {
      sender: agentMessagePrimarySender(message.from)?.name ?? null,
      line: firstLine(text)
    }
  }
  const run = message.automationRun
  if (run) {
    return {
      sender: run.automation.name,
      line: t('components.native-chat.botFold.ran', 'Ran')
    }
  }
  if (message.automationSaved) {
    return {
      sender: message.automationSaved.automation.name,
      line:
        message.automationSaved.change === 'created'
          ? t('components.native-chat.botFold.automationCreated', 'Automation created')
          : t('components.native-chat.botFold.automationUpdated', 'Automation updated')
    }
  }
  if (message.waitEnded) {
    return {
      sender: message.waitEnded.automation.name,
      line: t('components.native-chat.botFold.waitOver', 'Wait over')
    }
  }
  if (message.botItemNote) {
    // The fold's own mark says an item changed, so the line says what became of which.
    const items = botItemNoteItems(message.botItemNote)
    return {
      sender: null,
      line: `${items.map((item) => item.title).join(', ')} · ${botItemStatusName(items.at(-1)!.status, t)}`
    }
  }
  const card = nativeChatBotMessageCardOf(message)
  if (card) {
    return { sender: null, line: cardLine(card.kind, t) }
  }
  const notice = nativeChatNoticeBlock(message.blocks)
  if (notice?.automationResult) {
    return {
      sender: notice.automationResult.automationName,
      line: firstLine(notice.automationResult.result)
    }
  }
  const noticeCard = notice ? nativeChatBotCardOf(notice) : null
  if (noticeCard) {
    return { sender: null, line: noticeCardLine(noticeCard, t) }
  }
  if (notice?.botContext) {
    return { sender: null, line: contextLine(notice.botContext, t) }
  }
  const agents = nativeChatRosterRowAgents(message)
  if (agents.length > 0) {
    // One is named, several are counted, as their own row says it.
    return {
      sender: null,
      line:
        agents.length === 1
          ? agents[0]!.label
          : nativeChatSubagentGroupHeader(agents, sayNativeChatSubagentGroupWith(t)).headline
    }
  }
  return {
    sender: null,
    line: firstLine(deriveNativeChatRowContent(message.blocks).markdown)
  }
}

/** Kept per row and language, so a fold re-rendering for a new arrival words only the new row. */
export function nativeChatBotUpdateLine(
  message: NativeChatMessage,
  t: Translate
): NativeChatBotUpdateLine {
  let byLanguage = lines.get(message)
  if (!byLanguage) {
    byLanguage = new Map()
    lines.set(message, byLanguage)
  }
  let line = byLanguage.get(t)
  if (!line) {
    line = deriveLine(message, t)
    byLanguage.set(t, line)
  }
  return line
}
