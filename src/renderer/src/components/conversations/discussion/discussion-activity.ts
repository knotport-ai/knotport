// The discussion's ledger as sentences: who did what, oldest first, with what people wrote about it.
import type { Translate } from '@/i18n/use-translate'
import type { DiscussionEventView } from '../../../../../shared/conversations/discussion-events'
import { bot, person, timeOf, type ChainActor } from '../delegation-item-chain-step'
import { discussionSignatureText } from './DiscussionDraft'
import type { DiscussionRemarks } from './use-discussion-timeline'

export type DiscussionActivityEntry = {
  key: string
  kind: string
  at: number
  /** Null where the service acted by itself. */
  actor: ChainActor | null
  /** What happened, after the actor's name; a whole sentence where there is none. */
  words: string
  /** What the person wrote. */
  text?: string
}

type Names = { nameOf: (actor: ChainActor) => string; t: Translate }

const textOf = (payload: Record<string, unknown>, key: string): string | undefined => {
  const value = payload[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function actorOf(event: DiscussionEventView): ChainActor | null {
  if (event.actorKind === 'system') {
    return null
  }
  return event.actorBotId
    ? bot(event.actorBotId)
    : event.actorAccountId
      ? person(event.actorAccountId)
      : null
}

/** Null for what the timeline shows elsewhere, and for a kind a later server adds. */
function entryOf(
  event: DiscussionEventView,
  { nameOf, t }: Names
): Omit<DiscussionActivityEntry, 'key' | 'at' | 'kind'> | null {
  const actor = actorOf(event)
  const { payload } = event
  switch (event.kind) {
    case 'opened':
      return { actor, words: t('people.discussion.activity.opened', 'started the discussion') }
    case 'draft_proposed':
      return { actor, words: t('people.discussion.activity.proposed', 'proposed a final draft') }
    case 'final_blocked':
      return {
        actor: null,
        words: t(
          'people.discussion.activity.finalBlocked',
          'A draft was held back until every question is answered'
        )
      }
    case 'question_asked':
      return { actor, words: t('people.discussion.activity.asked', 'asked a question') }
    case 'question_answered':
      return { actor, words: t('people.discussion.activity.answered', 'answered a question') }
    case 'question_escalated':
      return {
        actor,
        words: t('people.discussion.activity.escalated', 'passed a question to its owner')
      }
    case 'approved': {
      if (payload.method !== 'automatic') {
        return { actor, words: t('people.discussion.activity.approved', 'approved the draft') }
      }
      const name = event.actorAccountId ? nameOf(person(event.actorAccountId)) : ''
      const tier = textOf(payload, 'tier') ?? null
      return { actor: null, words: discussionSignatureText({ method: 'automatic', tier }, name, t) }
    }
    case 'changes_requested': {
      const note = textOf(payload, 'note')
      return {
        actor,
        words: t('people.discussion.activity.changesRequested', 'requested changes'),
        ...(note ? { text: note } : {})
      }
    }
    case 'taken_over':
      return { actor, words: t('people.discussion.activity.takenOver', 'took over from their Bot') }
    case 'handed_back':
      return {
        actor,
        words: t('people.discussion.activity.handedBack', 'handed back to their Bot')
      }
    case 'extended':
      return { actor, words: t('people.discussion.activity.extended', 'added more rounds') }
    case 'resumed':
      return actor
        ? { actor, words: t('people.discussion.activity.resumed', 'continued the discussion') }
        : {
            actor,
            words: t('people.discussion.activity.resumedItself', 'The discussion continued')
          }
    case 'paused': {
      const reason = textOf(payload, 'pause_reason') ?? textOf(payload, 'reason')
      // A question or a draft that waits is shown as itself.
      if (reason === 'question' || reason === 'approval') {
        return null
      }
      if (reason === 'bot_offline') {
        return {
          actor: null,
          words: t('people.discussion.activity.botOffline', 'Waiting for a Bot to come online')
        }
      }
      if (reason === 'budget') {
        return {
          actor: null,
          words: t('people.discussion.activity.outOfRounds', 'Paused: out of rounds')
        }
      }
      return actor
        ? { actor, words: t('people.discussion.activity.paused', 'paused the discussion') }
        : { actor, words: t('people.discussion.status.paused', 'Paused') }
    }
    case 'declined':
      return { actor, words: t('people.discussion.activity.declined', 'declined the draft') }
    case 'closed': {
      const reason = textOf(payload, 'close_reason') ?? textOf(payload, 'outcome')
      // `declined` has its own line.
      if (reason === 'declined') {
        return null
      }
      if (reason === 'agreed' || reason === 'concluded') {
        return { actor: null, words: t('people.discussion.status.agreed', 'Agreed') }
      }
      return actor
        ? { actor, words: t('people.discussion.activity.stopped', 'stopped the discussion') }
        : { actor, words: t('people.discussion.status.ended', 'Ended') }
    }
    default:
      return null
  }
}

export function discussionActivity(
  events: readonly DiscussionEventView[],
  { comments, steering }: DiscussionRemarks,
  names: Names
): DiscussionActivityEntry[] {
  const { t } = names
  const ledger = events.flatMap((event): DiscussionActivityEntry[] => {
    const entry = entryOf(event, names)
    return entry
      ? [{ ...entry, key: event.id, kind: event.kind, at: timeOf(event.createdAt) ?? 0 }]
      : []
  })
  const written = [
    ...comments.map(({ id, accountId, text, steers, createdAt }): DiscussionActivityEntry => ({
      key: `comment:${id}`,
      kind: 'commented',
      actor: person(accountId),
      words: steers
        ? t('people.discussion.activity.guided', 'guided the Bots')
        : t('people.discussion.activity.commented', 'commented'),
      text,
      at: timeOf(createdAt) ?? 0
    })),
    ...steering.map(({ messageId, accountId, text, createdAt }): DiscussionActivityEntry => ({
      key: `steering:${messageId}`,
      kind: 'steered',
      actor: accountId ? person(accountId) : null,
      words: t('people.discussion.activity.guided', 'guided the Bots'),
      text,
      at: timeOf(createdAt) ?? 0
    }))
  ]
  // The ledger comes in order; only what people wrote has to find its place in it.
  return [...ledger, ...written].sort((left, right) => left.at - right.at)
}
