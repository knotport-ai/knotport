// The same discussion under revision 2, with its timeline, for tests only.
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { DiscussionView } from '../../../../../shared/conversations/discussion'
import type {
  DiscussionFinalDraftView,
  DiscussionQuestionView
} from '../../../../../shared/conversations/discussion-records'
import type {
  DiscussionTimelineView,
  DiscussionTimelineViewer
} from '../../../../../shared/conversations/discussion-timeline'
import { ALICE, ALICE_BOT, BOB, BOB_BOT, discussionDelegation } from './discussion-test-data'

const at = (minute: number): string => `2026-12-08T00:${String(minute).padStart(2, '0')}:00Z`

export const DRAFT_TEXT =
  '1. Finance keeps **60%** of the budget.\n2. Marketing gets the rest.\n\n   Review on 5 January.'

export function finalDraft(
  overrides: Partial<DiscussionFinalDraftView> = {}
): DiscussionFinalDraftView {
  return {
    version: 2,
    sha256: 'a'.repeat(64),
    text: DRAFT_TEXT,
    turnIndex: 4,
    messageId: null,
    proposedBy: { kind: 'bot', botId: BOB_BOT, accountId: BOB },
    hasKeyActions: false,
    keyActions: [],
    proposedAt: at(4),
    status: 'pending_signoff',
    ...overrides
  }
}

export function openQuestion(
  overrides: Partial<DiscussionQuestionView> = {}
): DiscussionQuestionView {
  return {
    id: 'q1',
    question: 'What is the total budget?',
    askedByBotId: ALICE_BOT,
    askedInTurn: 3,
    addressedTo: 'owner',
    addressedAccountId: ALICE,
    open: true,
    answer: null,
    answeredBy: null,
    answeredAt: null,
    createdAt: at(3),
    ...overrides
  }
}

export function discussionRev2(
  discussion: Partial<DiscussionView> = {},
  overrides: Partial<DelegationView> = {}
): DelegationView {
  return discussionDelegation(
    {
      revision: 2,
      turnCount: 3,
      turnBudget: 12,
      maxTurns: 40,
      currentRound: 2,
      roundBudget: 6,
      maxRounds: 20,
      ...discussion
    },
    { itemNumber: 12, ...overrides }
  )
}

export function timelineView({
  viewer,
  ...overrides
}: Partial<Omit<DiscussionTimelineView, 'viewer'>> & {
  viewer?: Partial<DiscussionTimelineViewer> | null
} = {}): DiscussionTimelineView {
  return {
    finalDraft: null,
    questions: [],
    rounds: [
      {
        index: 1,
        summary: 'Finance proposes a split\nMarketing asks for more',
        turns: [
          turn(1, 'Finance keeps 70%.', ALICE_BOT, ALICE),
          turn(2, 'We need 40%.', BOB_BOT, BOB)
        ]
      },
      {
        index: 2,
        summary: 'Finance offers 40%',
        turns: [turn(3, 'Then 40% it is.', ALICE_BOT, ALICE)]
      }
    ],
    events: [],
    ...overrides,
    viewer:
      viewer === null
        ? null
        : {
            accountId: ALICE,
            isParty: true,
            sideBotId: ALICE_BOT,
            signoff: { tier: 'ask_every_time', source: 'default' },
            pendingSignoff: false,
            questionsForYou: [],
            takenOver: false,
            actions: ['pause', 'extend', 'stop', 'take_over'],
            ...viewer
          }
  }
}

function turn(index: number, body: string, botId: string, accountId: string) {
  return {
    index,
    round: Math.ceil(index / 2),
    messageId: null,
    speaker: { kind: 'bot' as const, botId, accountId },
    summary: body,
    body,
    final: false,
    blockedBy: [],
    deleted: false,
    createdAt: at(index)
  }
}
