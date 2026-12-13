import type {
  ConnectorActsFor,
  ConnectorAnswer
} from '../../shared/connectors/connector-cloud-contract'
import type { ExternalConversationLink } from '../../shared/connectors/external-conversation-link'
import { currentChat } from './external-conversation-chat'
import { answerChatPrompt } from './external-conversation-chat-prompts'
import type { ConversationEvents } from './external-conversation-events'
import { requireLink } from './external-conversation-links'
import type { ExternalConversationHost } from './external-conversation-host'
import type { ExternalConversationSeamDeps } from './external-conversation-seam'
import { refused, type ConversationKey, type Delivery } from './external-conversation-types'

export type AnswerSeam = Pick<ExternalConversationSeamDeps, 'store' | 'actsForOf'> & {
  events: ConversationEvents | null
}

/** Tool/shell execution approvals require an authenticated owner; non-owner requesters cannot self-approve in-thread. */
export function isOwnerApprovalAuthorized(
  link: ExternalConversationLink,
  actsFor: ConnectorActsFor | undefined,
  answeredByRole?: 'owner' | 'member' | null
): boolean {
  if (answeredByRole !== undefined) {
    return answeredByRole === 'owner'
  }
  if (link.bot) {
    return actsFor === 'owner'
  }
  return actsFor === undefined || actsFor === 'owner'
}

/** A connector's answer to the prompt its conversation's agent shows. */
export async function answerConversation(
  host: ExternalConversationHost,
  seam: AnswerSeam,
  key: ConversationKey,
  answer: {
    promptId: string
    signal: AbortSignal
    /** Verified role of the account clicking the prompt in the external thread, when supplied by the connector. */
    answeredByRole?: 'owner' | 'member' | null
  } & ConnectorAnswer
): Promise<Delivery> {
  if (answer.signal.aborted) {
    return refused('connectors_disabled')
  }
  const { link } = requireLink(seam.store, key)
  // An answer is a delivery too, so a bot's is checked against the bot (paused, gone, bots off).
  const botRefusal = link.bot && (host.bots ? host.bots.refusal(link.bot.botId) : 'bot_not_found')
  if (botRefusal) {
    return refused(botRefusal)
  }
  const chat = currentChat(host.chat)
  const work = await chat?.currentWork(link.sessionId)
  const pendingItem = work?.actionablePrompts().find(({ itemId }) => itemId === answer.promptId)
  if (
    pendingItem?.body.kind === 'approval' &&
    !isOwnerApprovalAuthorized(link, seam.actsForOf?.(link.sessionId), answer.answeredByRole)
  ) {
    return refused('owner_approval_required')
  }
  // The cloud knows of its own answer, so it is never told as answered in Knotport. Taken first: the
  // agent may work on before the answer settles.
  const keep = seam.events?.answering(link.paneKey, answer.promptId)
  // Kept unless it surely landed: an unproven one at worst reads answered in Knotport, as before.
  let outcome: Delivery | null = null
  try {
    outcome = await answerChatPrompt(chat, link, answer)
    return outcome
  } finally {
    if (outcome?.outcome !== 'accepted') {
      keep?.()
    }
  }
}
