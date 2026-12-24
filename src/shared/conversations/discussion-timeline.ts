// One discussion's whole record as every surface reads it: rounds, turns, questions, draft and ledger.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { DelegationSnapshotWire, type DelegationSnapshot } from './delegation-wire'
import {
  DiscussionEventWire,
  toDiscussionEventView,
  type DiscussionEventView
} from './discussion-events'
import {
  DiscussionFinalDraftWire,
  DiscussionQuestionWire,
  toDiscussionFinalDraftView,
  toDiscussionQuestionView,
  type DiscussionFinalDraftView,
  type DiscussionQuestionView
} from './discussion-records'
import { toDiscussionSignoffView, type DiscussionSignoffView } from './discussion-signoff-policy'

export const DISCUSSION_ACTIONS = [
  'approve',
  'request_changes',
  'decline',
  'pause',
  'continue',
  'extend',
  'stop',
  'take_over',
  'hand_back',
  'answer_question'
] as const
export type DiscussionAction = (typeof DISCUSSION_ACTIONS)[number]

const TurnWire = lazyZodSchema(() =>
  z.object({
    turn_index: z.number().int().positive(),
    round_index: z.number().int().positive(),
    message_id: z.string().nullable().optional(),
    speaker: z.object({
      kind: z.string(),
      bot_id: z.string().nullable().optional(),
      account_id: z.string().nullable().optional()
    }),
    summary: z.string().nullable().optional(),
    body: z.string().nullable().optional(),
    is_final: z.boolean().optional(),
    final_blocked_by: z.array(z.string()).nullable().optional(),
    deleted: z.boolean().optional(),
    created_at: z.string()
  })
)

const TimelineWire = lazyZodSchema(() =>
  z.object({
    delegation: DelegationSnapshotWire,
    final_draft: DiscussionFinalDraftWire.nullable().optional(),
    open_questions: z.array(DiscussionQuestionWire).default([]),
    rounds: z
      .array(
        z.object({
          round_index: z.number().int().positive(),
          summary: z.string().nullable().optional(),
          turns: z.array(TurnWire).default([])
        })
      )
      .default([]),
    events: z.array(DiscussionEventWire).default([]),
    viewer: z
      .object({
        account_id: z.string(),
        is_party: z.boolean().default(false),
        side_bot_id: z.string().nullable().optional(),
        signoff: z.object({ tier: z.string(), source: z.string() }).nullable().optional(),
        pending_signoff: z.boolean().default(false),
        questions_for_you: z.array(z.string()).default([]),
        taken_over: z.boolean().default(false),
        actions: z.array(z.string()).default([])
      })
      .nullable()
      .optional()
  })
)

export type DiscussionTimelineTurn = {
  index: number
  round: number
  messageId: string | null
  speaker: { kind: 'bot' | 'person'; botId: string | null; accountId: string | null }
  summary: string
  body: string
  final: boolean
  blockedBy: string[]
  deleted: boolean
  createdAt: string
}

export type DiscussionTimelineRound = {
  index: number
  summary: string
  turns: DiscussionTimelineTurn[]
}

export type DiscussionTimelineViewer = {
  accountId: string
  isParty: boolean
  sideBotId: string | null
  signoff: DiscussionSignoffView | null
  pendingSignoff: boolean
  questionsForYou: string[]
  takenOver: boolean
  actions: DiscussionAction[]
}

export type DiscussionTimelineView = {
  finalDraft: DiscussionFinalDraftView | null
  /** Open and answered alike, oldest first. */
  questions: DiscussionQuestionView[]
  rounds: DiscussionTimelineRound[]
  events: DiscussionEventView[]
  viewer: DiscussionTimelineViewer | null
}

export function parseDiscussionTimeline(value: unknown): {
  delegation: DelegationSnapshot
  timeline: DiscussionTimelineView
} {
  const wire = TimelineWire.parse(value)
  return {
    delegation: wire.delegation,
    timeline: {
      finalDraft: wire.final_draft ? toDiscussionFinalDraftView(wire.final_draft) : null,
      questions: wire.open_questions.map(toDiscussionQuestionView),
      rounds: wire.rounds.map((round) => ({
        index: round.round_index,
        summary: round.summary ?? '',
        turns: round.turns.map((turn) => ({
          index: turn.turn_index,
          round: turn.round_index,
          messageId: turn.message_id ?? null,
          speaker: {
            kind: turn.speaker.kind === 'person' ? 'person' : 'bot',
            botId: turn.speaker.bot_id ?? null,
            accountId: turn.speaker.account_id ?? null
          },
          summary: turn.summary ?? '',
          body: turn.body ?? '',
          final: turn.is_final === true,
          blockedBy: turn.final_blocked_by ?? [],
          deleted: turn.deleted === true,
          createdAt: turn.created_at
        }))
      })),
      events: wire.events.map(toDiscussionEventView),
      viewer: wire.viewer
        ? {
            accountId: wire.viewer.account_id,
            isParty: wire.viewer.is_party,
            sideBotId: wire.viewer.side_bot_id ?? null,
            signoff: wire.viewer.signoff ? toDiscussionSignoffView(wire.viewer.signoff) : null,
            pendingSignoff: wire.viewer.pending_signoff,
            questionsForYou: wire.viewer.questions_for_you,
            takenOver: wire.viewer.taken_over,
            actions: DISCUSSION_ACTIONS.filter((action) => wire.viewer?.actions.includes(action))
          }
        : null
    }
  }
}
