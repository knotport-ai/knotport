// What the owner said about proposals and suggestions: the raw events, kept until Dream has written
// what they mean to the bot's memory.
import type SyncDatabase from '../../sqlite/sync-database'
import { GOAL_TIMES, type GoalFeedbackKind } from '../../../shared/bots/bot-goals'
import { feedbackOf, type GoalFeedbackRecord } from './goal-store-rows'

export type GoalFeedbackActor = { kind: 'owner'; device: 'desktop' | 'phone' }

export type GoalFeedbackInput = {
  botId: string
  goalId: string | null
  proposalId?: string
  proposalKey?: string
  kind: GoalFeedbackKind
  title: string
  urgent?: boolean
  actor: GoalFeedbackActor
}

/** This many urgent proposals passed on in a row stop a goal from interrupting for a while. */
export const URGENT_PASSES_TO_QUIET = 2

export class GoalFeedback {
  constructor(private readonly db: SyncDatabase) {}

  add(input: GoalFeedbackInput, now: number): void {
    this.db
      .prepare(
        `INSERT INTO goal_feedback
           (bot_id, goal_id, proposal_id, kind, proposal_key, title, urgent, actor, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.botId,
        input.goalId,
        input.proposalId ?? null,
        input.kind,
        input.proposalKey ?? null,
        input.title,
        input.urgent ? 1 : 0,
        JSON.stringify(input.actor),
        now
      )
  }

  /** Events no memory holds yet, oldest first. */
  owed(botId: string): GoalFeedbackRecord[] {
    return this.db
      .prepare(
        'SELECT * FROM goal_feedback WHERE bot_id = ? AND consolidated = 0 ORDER BY id LIMIT 200'
      )
      .all(botId)
      .flatMap(feedbackOf)
  }

  consolidated(ids: readonly number[]): void {
    this.db
      .prepare(
        'UPDATE goal_feedback SET consolidated = 1 WHERE id IN (SELECT value FROM json_each(?))'
      )
      .run(JSON.stringify(ids))
  }

  recent(goalId: string, since: number): GoalFeedbackRecord[] {
    return this.db
      .prepare(
        'SELECT * FROM goal_feedback WHERE goal_id = ? AND at >= ? ORDER BY id DESC LIMIT 100'
      )
      .all(goalId, since)
      .flatMap(feedbackOf)
  }

  /** The goal's last urgent proposals were each passed on, so its next ones wait for a digest. Putting
   *  one off says nothing of that either way. */
  urgentQuieted(goalId: string, now: number): boolean {
    const last = this.recent(goalId, now - GOAL_TIMES.notNow)
      .filter((entry) => entry.urgent && entry.kind !== 'snooze')
      .slice(0, URGENT_PASSES_TO_QUIET)
    return (
      last.length === URGENT_PASSES_TO_QUIET &&
      last.every((entry) => entry.kind === 'not_now' || entry.kind === 'less_like_this')
    )
  }
}
