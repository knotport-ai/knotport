// Which kept alerts still have something to answer, read where the bots' questions and proposals are kept.
// The bots DB worker writes both and gives out what waited, one call after the other, so nothing is
// answered between this look and the card it is for.
import type SyncDatabase from '../sqlite/sync-database'
import { ITEM_DISPLAY_STATUS } from '../bots/bot-items-rows'
import {
  soonestOf,
  type AlertRef,
  type AttentionTarget,
  type BriefingNews,
  type HeldAlert
} from './attention-alert'
import { readSource } from './rhythm-sources'

type Stores = {
  /** The items file. */
  items: string
  /** The goals database, which this is called with open. */
  goals: SyncDatabase
  now: number
}

type Question = NonNullable<AttentionTarget['question']>

function unansweredQuestions(items: string, asked: readonly Question[]): readonly Question[] {
  const open = readSource(items, (db) => {
    const read = db.prepare(
      `SELECT ${ITEM_DISPLAY_STATUS} AS status, question_event FROM items WHERE uid = ?`
    )
    return asked.filter(({ uid, event }) => {
      const item = read.get(uid)
      // A later question on the item alerts by itself.
      return item?.status === 'needs_you' && Number(item.question_event ?? 0) <= event
    })
  })
  return open ?? asked
}

/** Its proposals that nobody answered or put off, and whose goal still runs. */
function unansweredProposals(
  { rollupId, proposals }: BriefingNews,
  { goals, now }: Stores
): BriefingNews['proposals'] {
  const open = goals
    .prepare(
      `SELECT p.id FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
        WHERE p.rollup_id = ? AND p.state = 'presented' AND g.status = 'active'
          AND COALESCE(p.snoozed_until, 0) <= ?`
    )
    .all(rollupId, now)
    .map(({ id }) => id)
  return proposals.filter(({ id }) => open.includes(id))
}

/** What can't be read counts as unanswered: one alert too many beats one that never comes. */
function orAll<T>(read: () => T, all: T): T {
  try {
    return read()
  } catch {
    console.warn('[attention] could not tell whether a kept alert was answered')
    return all
  }
}

export function stillOpen(
  alerts: readonly HeldAlert[],
  stores: Stores
): { gone: AlertRef[]; fewer: HeldAlert[] } {
  const gone: AlertRef[] = []
  const fewer: HeldAlert[] = []
  const questions = alerts.flatMap(({ target }) => target.question ?? [])
  const open = new Set(
    questions.length > 0
      ? orAll(() => unansweredQuestions(stores.items, questions), questions)
      : questions
  )
  for (const alert of alerts) {
    const { id, version, target } = alert
    const { question, briefing } = target
    if (question && !open.has(question)) {
      gone.push({ id, version })
    }
    if (briefing) {
      const proposals = orAll(() => unansweredProposals(briefing, stores), briefing.proposals)
      if (proposals.every(({ aside }) => aside)) {
        gone.push({ id, version })
      } else if (proposals.length < briefing.proposals.length) {
        fewer.push({
          ...alert,
          target: { ...target, briefing: { ...briefing, proposals } },
          ...soonestOf(proposals)
        })
      }
    }
  }
  return { gone, fewer }
}
