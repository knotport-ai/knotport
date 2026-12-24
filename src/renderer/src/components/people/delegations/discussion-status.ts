// The one line that says how a bot-to-bot discussion stands, in the chat, the panel and the rail.
import { getIntlLocale } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import {
  discussionAwaitsAnswerBy,
  discussionAwaitsApprovalBy,
  type DiscussionView
} from '../../../../../shared/conversations/discussion'
import type { GroupConversationView } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { LiveDelegationView } from '../../conversations/conversation-agent-runs'

export type DiscussionParticipant = {
  botId: string
  ownerAccountId: AccountId
  name: string
  ownerName: string
}

export type DiscussionPair = { initiator: DiscussionParticipant; invitee: DiscussionParticipant }

/** Who paused or ended it, once the discussion's events were read. */
export type DiscussionActor = { accountId: AccountId; name: string } | null

export function discussionPairOf(
  delegation: DelegationView,
  names: { bot: (botId: string) => string; person: (accountId: AccountId) => string }
): DiscussionPair {
  const { fromBotId, toBotId, fromAccountId, toAccountId } = delegation
  const participant = (botId: string | null, ownerAccountId: AccountId): DiscussionParticipant => ({
    botId: botId ?? '',
    ownerAccountId,
    name: botId ? names.bot(botId) : '',
    ownerName: names.person(ownerAccountId)
  })
  return {
    initiator: participant(fromBotId, fromAccountId),
    invitee: participant(toBotId, toAccountId)
  }
}

export function nextSpeakerOf(
  discussion: DiscussionView,
  { initiator, invitee }: DiscussionPair
): DiscussionParticipant | null {
  return [initiator, invitee].find(({ botId }) => botId === discussion.nextSpeakerBotId) ?? null
}

/** Which discussion this is to whoever reads it, from who started it: never a handoff. */
export function discussionHeading(
  { initiator, invitee }: DiscussionPair,
  viewerAccountId: AccountId,
  t: Translate
): string {
  return viewerAccountId === initiator.ownerAccountId
    ? t('people.discussion.headingWith', "Discussion with {{owner}}'s {{bot}}", {
        owner: invitee.ownerName,
        bot: invitee.name
      })
    : viewerAccountId === invitee.ownerAccountId
      ? t('people.discussion.headingFrom', "Discussion from {{owner}}'s {{bot}}", {
          owner: initiator.ownerName,
          bot: initiator.name
        })
      : t('people.discussion.headingBetween', 'Discussion between {{first}} and {{second}}', {
          first: initiator.name,
          second: invitee.name
        })
}

type StatusInput = {
  delegation: LiveDelegationView
  discussion: DiscussionView
  pair: DiscussionPair
  viewerAccountId: AccountId
  actor?: DiscussionActor
  t: Translate
}

const ownerNames = (owners: readonly DiscussionParticipant[]): string =>
  new Intl.ListFormat(getIntlLocale(), { type: 'conjunction' }).format(
    owners.map(({ ownerName }) => ownerName)
  )

function approvalText({ discussion, pair, viewerAccountId, t }: StatusInput): string {
  const owners = [pair.initiator, pair.invitee]
  const waiting = owners.filter(({ ownerAccountId }) =>
    discussionAwaitsApprovalBy(discussion, ownerAccountId)
  )
  if (waiting.some(({ ownerAccountId }) => ownerAccountId === viewerAccountId)) {
    return t('people.discussion.status.waitingForYourApproval', 'Waiting for your approval')
  }
  if (waiting.length === 0) {
    return t('people.discussion.status.agreed', 'Agreed')
  }
  const name = ownerNames(waiting)
  const own = discussion.approval?.approved.find(({ accountId }) => accountId === viewerAccountId)
  if (own?.method === 'automatic') {
    return t(
      'people.discussion.status.youConfirmedAutomatically',
      'Confirmed for you automatically · Waiting for {{name}}',
      { name }
    )
  }
  return own
    ? t('people.discussion.status.youApproved', 'You approved · Waiting for {{name}}', { name })
    : t('people.discussion.status.waitingForApproval', 'Waiting for {{name}} to approve', { name })
}

function questionText({ discussion, pair, viewerAccountId, t }: StatusInput): string {
  if (discussionAwaitsAnswerBy(discussion, viewerAccountId)) {
    // The snapshot counts every open question; it says which are the viewer's only by naming them.
    return discussion.questionCounts.open === 1
      ? t('people.discussion.status.needsYouOne', 'Needs you · 1 question')
      : t('people.discussion.status.needsYouAnswers', 'Needs you · open questions')
  }
  const waiting = [pair.initiator, pair.invitee].filter(({ ownerAccountId }) =>
    discussionAwaitsAnswerBy(discussion, ownerAccountId)
  )
  return waiting.length > 0
    ? t('people.discussion.status.waitingForAnswer', 'Waiting for {{name}} to answer', {
        name: ownerNames(waiting)
      })
    : t('people.discussion.status.openQuestions', 'Waiting for an answer')
}

function pausedText(input: StatusInput): string {
  const { discussion, pair, viewerAccountId, actor = null, t } = input
  const next = nextSpeakerOf(discussion, pair)
  switch (discussion.pauseReason) {
    case 'budget':
      if (discussion.revision >= 2) {
        return t('people.discussion.status.outOfRounds', 'Paused · out of rounds')
      }
      return t('people.discussion.status.pausedBudget', 'Paused after {{turns}} turns', {
        turns: discussion.turnCount
      })
    case 'admin':
      return t('people.discussion.status.pausedAdmin', 'Paused by a group admin')
    case 'stalled':
      return next
        ? t('people.discussion.status.pausedStalled', 'Paused · {{bot}} is unavailable', {
            bot: next.name
          })
        : t('people.discussion.status.paused', 'Paused')
    case 'owner':
      // An owner who stops their own bot's turn, or never answers it, is the one it waits for.
      if (actor && actor.accountId !== next?.ownerAccountId) {
        return t('people.discussion.status.pausedBy', 'Paused by {{name}}', { name: actor.name })
      }
      if (!next) {
        return t('people.discussion.status.paused', 'Paused')
      }
      return next.ownerAccountId === viewerAccountId
        ? t('people.discussion.status.waitingForYou', 'Paused · waiting for you')
        : t('people.discussion.status.waitingForOwner', 'Paused · waiting for {{name}}', {
            name: next.ownerName
          })
    case 'approval':
      return approvalText(input)
    case 'question':
      return questionText(input)
    case 'bot_offline':
      return next
        ? t('people.discussion.status.botOffline', 'Waiting for {{bot}} to come online', {
            bot: next.name
          })
        : t('people.discussion.status.paused', 'Paused')
    case 'other':
    case null:
      return t('people.discussion.status.paused', 'Paused')
  }
}

function closedText({ discussion, pair, actor = null, t }: StatusInput): string {
  if (discussion.closeReason === 'declined') {
    return actor
      ? t('people.discussion.status.declinedBy', 'Declined by {{name}}', { name: actor.name })
      : t('people.discussion.status.declined', 'Declined')
  }
  if (discussion.closeReason === 'stopped') {
    return actor
      ? t('people.discussion.status.stoppedBy', 'Stopped by {{name}}', { name: actor.name })
      : t('people.discussion.status.stopped', 'Stopped')
  }
  switch (discussion.outcome) {
    case 'concluded': {
      const approved = [pair.initiator, pair.invitee].filter(({ ownerAccountId }) =>
        discussion.approval?.approved.some(({ accountId }) => accountId === ownerAccountId)
      )
      return approved.length > 0
        ? t('people.discussion.status.agreedConfirmed', 'Agreed · Confirmed by {{names}}', {
            names: ownerNames(approved)
          })
        : t('people.discussion.status.agreed', 'Agreed')
    }
    case 'stopped':
      return actor
        ? t('people.discussion.status.endedBy', 'Ended by {{name}}', { name: actor.name })
        : t('people.discussion.status.ended', 'Ended')
    case 'turn_limit':
      if (discussion.revision >= 2) {
        return t('people.discussion.status.noAgreement', 'Ended without agreement')
      }
      return t('people.discussion.status.turnLimit', 'Ended at {{turns}} turns without agreement', {
        turns: discussion.maxTurns
      })
    case 'expired':
      return t('people.discussion.status.expired', 'Expired')
    case 'other':
    case null:
      return t('people.discussion.status.ended', 'Ended')
  }
}

/** Where an open discussion is: "Round 2 of 6". */
export function discussionRoundText(discussion: DiscussionView, t: Translate): string {
  return t('people.discussion.round', 'Round {{round}} of {{rounds}}', {
    round: Math.min(discussion.currentRound, discussion.roundBudget),
    rounds: discussion.roundBudget
  })
}

function activeText({ discussion, pair, viewerAccountId, t }: StatusInput): string {
  const writer = discussion.awaitingPersonAccountId
  if (!writer) {
    return t('people.discussion.status.live', 'Active')
  }
  if (writer === viewerAccountId) {
    return t('people.discussion.status.yourTurn', 'Needs you · your turn')
  }
  const owner = [pair.initiator, pair.invitee].find(
    ({ ownerAccountId }) => ownerAccountId === writer
  )
  return t('people.discussion.status.waitingForWriter', 'Waiting for {{name}} to write', {
    name: owner?.ownerName ?? ''
  })
}

export function discussionStatusText(input: StatusInput): string {
  const { delegation, discussion, pair, viewerAccountId, t } = input
  if (discussion.revision >= 2 && discussion.phase !== 'closed') {
    const state = discussion.phase === 'paused' ? pausedText(input) : activeText(input)
    return `${state} · ${discussionRoundText(discussion, t)}`
  }
  if (discussion.phase === 'paused') {
    return pausedText(input)
  }
  if (discussion.phase === 'closed') {
    return closedText(input)
  }
  if (discussion.turnCount === 0 && delegation.state === 'requested' && !delegation.botWorking) {
    return pair.invitee.ownerAccountId === viewerAccountId
      ? t('people.discussion.status.waitingForYourBot', 'Waiting for your Bot')
      : t('people.discussion.status.waitingForBot', "Waiting for {{name}}'s Bot", {
          name: pair.invitee.ownerName
        })
  }
  // The turn being written; after the last one only its close is still to come.
  const writing = discussion.nextSpeakerBotId ? 1 : 0
  return t('people.discussion.status.active', 'Discussing · turn {{turn}} of {{budget}}', {
    turn: Math.min(discussion.turnCount + writing, discussion.turnBudget),
    budget: discussion.turnBudget
  })
}

/** What came of a closed discussion, without the line the app itself writes when an owner ends it. */
export function discussionResultText(
  delegation: DelegationView,
  discussion: DiscussionView
): string | null {
  if (discussion.phase !== 'closed') {
    return null
  }
  const text = (delegation.resultText ?? delegation.declineReason)?.trim()
  return text && !/^Ended by .+\.$/.test(text) ? text : null
}

/** The same line for a row that knows only the group. */
export function delegationDiscussionStatus(
  delegation: DelegationView,
  viewerAccountId: AccountId,
  group: Pick<GroupConversationView, 'members' | 'botMembers'>,
  t: Translate
): string | null {
  return delegationRowStatus(
    delegation,
    viewerAccountId,
    {
      bot: (botId) => group.botMembers.find((bot) => bot.botId === botId)?.displayName ?? '',
      person: (id) => group.members.find(({ accountId }) => accountId === id)?.displayName ?? ''
    },
    t
  )
}

export function delegationRowStatus(
  delegation: LiveDelegationView,
  viewerAccountId: AccountId,
  names: Parameters<typeof discussionPairOf>[1],
  t: Translate
): string | null {
  const { discussion } = delegation
  return discussion
    ? discussionStatusText({
        delegation,
        discussion,
        pair: discussionPairOf(delegation, names),
        viewerAccountId,
        t
      })
    : null
}
