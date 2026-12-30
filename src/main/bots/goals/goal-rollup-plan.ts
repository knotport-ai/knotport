// What a briefing lists and in which order. Pure. A triage run only ever arranges proposals the host
// handed it; without one, or when it says nothing usable, the order is the host's own.
import type {
  GoalBriefingKind,
  GoalRollupCard,
  GoalRollupFilterReason,
  GoalRollupRef,
  GoalRollupRow
} from '../../../shared/bots/bot-goal-rollup-cards'
import { GOAL_LIMITS } from '../../../shared/bots/bot-goals'
import type { StoredGoalProposal } from './goal-proposal-row'

/** A triage run's answer once the host has checked it: ids of proposals it was handed, each used once. */
export type GoalRollupVerdict = {
  /** Every proposal the run was handed. */
  handed: readonly string[]
  ranked: readonly string[]
  merged: readonly { keep: string; also: readonly string[] }[]
  filtered: readonly { id: string; reason: GoalRollupFilterReason }[]
  summary?: string
}

/** A briefing before it has an id. */
export type GoalRollupDraft = Omit<GoalRollupCard, 'rollupId'>
type Listed = Pick<GoalRollupDraft, 'rows' | 'more' | 'filtered' | 'summary'>
type Rolled = Pick<StoredGoalProposal, 'id' | 'botId' | 'title' | 'rank' | 'urgency' | 'createdAt'>

const byRank = (a: Rolled, b: Rolled): number =>
  b.rank - a.rank || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)

/** Urgent ones first, then one from each bot in turn, each bot's best first: no bot fills the list. */
export function rollupOrder<T extends Rolled>(proposals: readonly T[]): T[] {
  const urgent = proposals.filter(({ urgency }) => urgency === 'urgent').toSorted(byRank)
  const byBot = new Map<string, T[]>()
  for (const proposal of proposals.filter(({ urgency }) => urgency !== 'urgent').toSorted(byRank)) {
    byBot.set(proposal.botId, [...(byBot.get(proposal.botId) ?? []), proposal])
  }
  const turns = [...byBot.values()]
  const longest = Math.max(0, ...turns.map((own) => own.length))
  const inTurn = Array.from({ length: longest }, (_, turn) =>
    turns.flatMap((own) => own[turn] ?? [])
  ).flat()
  return [...urgent, ...inTurn]
}

export function rollupList(
  proposals: readonly Rolled[],
  botName: (botId: string) => string,
  verdict: GoalRollupVerdict | null
): Listed {
  const ordered = rollupOrder(proposals)
  return (
    (verdict && triagedList(ordered, botName, verdict)) ?? {
      rows: rowsOf(ordered.slice(0, GOAL_LIMITS.rollupVisible), botName),
      more: rowsOf(ordered.slice(GOAL_LIMITS.rollupVisible), botName),
      filtered: []
    }
  )
}

const refOf = (
  { id, title, botId }: Rolled,
  botName: (botId: string) => string
): GoalRollupRef => ({
  botId,
  botName: botName(botId),
  id,
  title
})
const rowsOf = (proposals: readonly Rolled[], botName: (botId: string) => string) =>
  proposals.map((proposal) => refOf(proposal, botName))

function triagedList(
  ordered: readonly Rolled[],
  botName: (botId: string) => string,
  verdict: GoalRollupVerdict
): Listed | null {
  const byId = new Map(ordered.map((proposal) => [proposal.id, proposal]))
  const alsoOf = new Map<string, Rolled[]>()
  const folded = new Set<string>()
  for (const { keep, also } of verdict.merged) {
    const others = also.flatMap((id) => byId.get(id) ?? [])
    if (byId.has(keep) && others.length > 0) {
      alsoOf.set(keep, others)
      others.forEach(({ id }) => folded.add(id))
    }
  }
  const row = (proposal: Rolled): GoalRollupRow => {
    const also = alsoOf.get(proposal.id)
    return {
      ...refOf(proposal, botName),
      ...(also ? { also: rowsOf(also, botName) } : {})
    }
  }
  // Something urgent is never put aside on a model's word, nor through one it was merged into.
  const urgent = (id: string): boolean =>
    [byId.get(id), ...(alsoOf.get(id) ?? [])].some((proposal) => proposal?.urgency === 'urgent')
  const reasons = new Map(
    verdict.filtered.flatMap(({ id, reason }) =>
      byId.has(id) && !folded.has(id) && !urgent(id) ? [[id, reason] as const] : []
    )
  )
  const open = ordered.filter(({ id }) => !folded.has(id) && !reasons.has(id))
  const handed = new Set(verdict.handed)
  const place = new Map(verdict.ranked.map((id, index) => [id, index]))
  const ranked = open
    .filter(({ id }) => place.has(id))
    .toSorted((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0))
  if (ranked.length === 0) {
    return null
  }
  const first = [
    ...open.filter(({ id }) => urgent(id)),
    ...ranked.filter(({ id }) => !urgent(id)),
    // Drafted after the run began, so it never saw them.
    ...open.filter(({ id }) => !handed.has(id) && !urgent(id))
  ]
  const forgotten = open.filter(({ id }) => handed.has(id) && !place.has(id) && !urgent(id))
  return {
    ...(verdict.summary ? { summary: verdict.summary } : {}),
    rows: first.slice(0, GOAL_LIMITS.rollupVisible).map(row),
    more: [...first.slice(GOAL_LIMITS.rollupVisible), ...forgotten].map(row),
    filtered: ordered.flatMap((proposal) => {
      const reason = reasons.get(proposal.id)
      return reason ? [{ ...row(proposal), reason }] : []
    })
  }
}

/** The briefing with only the proposals it got: one answered meanwhile leaves, and a row whose first
 *  proposal left goes on with the next that says the same. */
export function rollupWith(draft: GoalRollupDraft, taken: ReadonlySet<string>): GoalRollupDraft {
  const left = <T extends GoalRollupRow>(row: T): T[] => {
    const { also = [], botId, botName, id, title } = row
    const [kept, ...others] = [{ botId, botName, id, title }, ...also].filter((ref) =>
      taken.has(ref.id)
    )
    const { also: _also, ...rest } = row
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the row's own fields, with another of its proposals first.
    return kept ? [{ ...rest, ...kept, ...(others.length > 0 ? { also: others } : {}) } as T] : []
  }
  return {
    ...draft,
    rows: draft.rows.flatMap(left),
    more: draft.more.flatMap(left),
    filtered: draft.filtered.flatMap(left)
  }
}

/** The half of the day a briefing belongs to. */
export const briefingKindAt = (now: number): Exclude<GoalBriefingKind, 'urgent'> =>
  new Date(now).getHours() < 12 ? 'morning' : 'afternoon'
