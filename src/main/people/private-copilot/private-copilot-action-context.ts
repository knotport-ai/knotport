import type { Bot } from '../../../shared/bot-types'
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { BotItemAddInput, BotItemWriteOutcome } from '../../bots/bot-items-input'
import type { BotItemsPeopleScope } from '../../bots/bot-items-people-scope'
import type { ActiveConversationMembership } from './private-copilot-guards'
import type { PrivateCopilotStore } from './private-copilot-store'

export type PrivateCopilotPrivateItemsPort = {
  add: (
    scope: BotItemsPeopleScope,
    input: BotItemAddInput,
    actor: { kind: 'bot'; botId: string; chatId: string }
  ) => Promise<BotItemWriteOutcome>
  cancel: (
    scope: BotItemsPeopleScope,
    uid: string,
    reason: string,
    actor: { kind: 'bot'; botId: string; chatId: string }
  ) => Promise<void>
}

export type PrivateCopilotDelegatePort = {
  delegate: (args: {
    target: Bot
    modelHint: string | null
    title: string
    scope: string
    sourceLink: string
    conversationTitle: string
  }) => Promise<{ sessionId: string; providerAgent: Bot['agent']; providerModel: string | null }>
  cancelSession?: (sessionId: string) => Promise<void>
}

export type PrivateCopilotActionContext = {
  accountId: AccountId
  store: PrivateCopilotStore
  membership: ActiveConversationMembership
  listLocalBots: () => readonly Bot[]
  privateItems: PrivateCopilotPrivateItemsPort
  delegatePort: PrivateCopilotDelegatePort
  isWriteFenceValid: () => boolean
  now: () => number
  emit: (conversationId: ConversationId) => void
}

export type PrivateCopilotMutationResult<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Always prefixed with `private-bot-` so shared `bot-items.sqlite` triggers refuse it defensively. */
export function privateCopilotChatId(conversationId: ConversationId): string {
  return `private-bot-copilot-${conversationId}`
}
