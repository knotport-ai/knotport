// Where the words typed in an opened delegation go: the answer it waits for from the viewer, a comment
// kept with it, or a message in the chat to one of its bots, which steers them while they still talk.
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { BotIdSchema, type MessageMentionView } from '../../../../shared/conversations/chat-view'
import { AccountIdSchema, type AccountId } from '../../../../shared/conversations/people'
import { useComposerPost } from './composer-bot-mention'
import type { DelegationAskKind } from './delegation-item-ask'
import type { ParticipantOf } from './delegation-participants'
import type { InlineDelegationActions } from './InlineDelegationBlock'

type Party = { mention: MessageMentionView; name: string }

const names = (text: string, name: string): boolean =>
  text.toLowerCase().includes(`@${name.toLowerCase()}`)

/** Whom a message about it is for: the bot the viewer named, their own, the one that opened it, then the
 *  other; between people, the other person. Null where neither bot takes the viewer's mentions. */
export function delegationCommentParty(
  { fromBotId, fromAccountId, toBotId, toAccountId }: DelegationView,
  viewerAccountId: AccountId,
  participantOf: ParticipantOf,
  canMention: (botId: string) => boolean,
  text = ''
): Party | null {
  const bots = [
    { id: fromBotId, own: fromAccountId === viewerAccountId },
    { id: toBotId, own: toAccountId === viewerAccountId }
  ].flatMap(({ id, own }) => {
    const name = id ? participantOf({ kind: 'bot', botId: id })?.name : undefined
    return id && name && canMention(id) ? [{ id, own, name }] : []
  })
  // The longest name first: one bot's name can start another's.
  const named = bots
    .filter(({ name }) => names(text, name))
    .sort((left, right) => right.name.length - left.name.length)[0]
  const bot = named ?? bots.find(({ own }) => own) ?? bots[0]
  if (bot) {
    const { id, name } = bot
    return { name, mention: { kind: 'bot', botId: BotIdSchema.parse(id), label: name } }
  }
  if (fromBotId || toBotId) {
    return null
  }
  const accountId = AccountIdSchema.parse(
    toAccountId === viewerAccountId ? fromAccountId : toAccountId
  )
  const name = participantOf({ kind: 'person', accountId })?.name ?? ''
  return { name, mention: { kind: 'person', accountId, label: name } }
}

type Send = (text: string) => Promise<boolean> | undefined

/** `comment` sends what is typed in the box, from anyone in the chat; `answer` what is written in the
 *  card that asks the viewer. Null only where nothing can be written, such as a closed group. */
export function useDelegationItemComment({
  delegation,
  number,
  kind,
  askKind,
  viewerAccountId,
  participantOf,
  canMention,
  actions
}: {
  delegation: DelegationView
  number: number
  kind: 'direct' | 'group'
  askKind: DelegationAskKind | null
  viewerAccountId: AccountId
  participantOf: ParticipantOf
  canMention: (botId: string) => boolean
  actions: InlineDelegationActions
}): { comment: Send; answer: Send } | null {
  const post = useComposerPost(delegation.conversationId)
  if (!post) {
    return null
  }
  const { onAnswer, onAskBack, onComment } = actions
  const reply = askKind === 'answer' ? onAnswer : askKind === 'request' ? onAskBack : undefined
  if (reply) {
    const answer: Send = (text) => {
      void reply(delegation, text)
      return undefined
    }
    return { comment: answer, answer }
  }
  // A mention sets a paused discussion going again and asks for a new agreement; a comment does not.
  const message: Send = (text) => {
    const party = delegationCommentParty(
      delegation,
      viewerAccountId,
      participantOf,
      canMention,
      text
    )
    if (party?.mention.kind === 'person' && kind === 'direct') {
      // No one else reads it there.
      post(text)
    } else if (party) {
      post(names(text, party.name) ? text : `@${party.name} ${text}`, [party.mention])
    } else {
      // Both bots listen to their owners alone: the words are for the people, who know it by its number.
      post(`${formatBotItemNumber(number)} ${text}`)
    }
    return undefined
  }
  // A service that numbers its items also keeps comments with them; an older one has only the chat.
  const kept = delegation.itemNumber !== undefined && onComment
  return { comment: kept ? (text) => onComment(delegation, text) : message, answer: message }
}
