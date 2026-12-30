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
import { onePieceWith, sameAsAll } from './goal-same-work'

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
/** What says whether two proposals are one piece of work. */
export type SameWork = Pick<
  StoredGoalProposal,
  'title' | 'scopeKey' | 'actionKind' | 'workKind' | 'seenAt' | 'assigneeBotId'
>
type Rolled = SameWork & Pick<StoredGoalProposal, 'id' | 'botId' | 'rank' | 'urgency' | 'createdAt'>
type BotName = (botId: string) => string
/** One row: the proposal that stands for it, and the others that say the same. */
type Group<T extends Rolled> = { kept: T; also: T[] }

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

/** A run's merges without the ones it had no ground for. Those keep a row of their own, right after. */
function groundedMerges(
  ordered: readonly Rolled[],
  { merged, ranked }: Pick<GoalRollupVerdict, 'merged' | 'ranked'>
): Pick<GoalRollupVerdict, 'merged' | 'ranked'> {
  const byId = new Map(ordered.map((proposal) => [proposal.id, proposal]))
  const apartOf = new Map<string, string[]>()
  const grounded = merged.map(({ keep, also }) => {
    const kept = byId.get(keep)
    const others = also.flatMap((id) => byId.get(id) ?? [])
    const same = new Set(kept ? onePieceWith(kept, others).map(({ id }) => id) : [])
    const apart = also.filter((id) => !same.has(id))
    apartOf.set(keep, apart)
    return { keep, also: [...same] }
  })
  return { merged: grounded, ranked: ranked.flatMap((id) => [id, ...(apartOf.get(id) ?? [])]) }
}

/** Folds what says the same into one row, in every briefing: a short one, one no model could arrange, and
 *  one whose arrangement missed it. What a run merged stays under the one it kept. */
function foldSame<T extends Rolled>(
  ordered: readonly T[],
  merged: GoalRollupVerdict['merged'] = []
): Group<T>[] {
  const byId = new Map(ordered.map((proposal) => [proposal.id, proposal]))
  const alsoOf = new Map(
    merged.flatMap(({ keep, also }) => {
      const others = also.flatMap((id) => byId.get(id) ?? [])
      return byId.has(keep) && others.length > 0 ? [[keep, others] as const] : []
    })
  )
  const folded = new Set([...alsoOf.values()].flat().map(({ id }) => id))
  const groups: Group<T>[] = []
  const single = ordered.filter(({ id }) => !folded.has(id))
  for (const proposal of [
    ...single.filter(({ id }) => alsoOf.has(id)),
    ...single.filter(({ id }) => !alsoOf.has(id))
  ]) {
    const own = [proposal, ...(alsoOf.get(proposal.id) ?? [])]
    const same = groups.find(({ kept, also }) =>
      own.every((other) => sameAsAll([kept, ...also], other))
    )
    if (same) {
      same.also.push(...own)
    } else {
      groups.push({ kept: proposal, also: own.slice(1) })
    }
  }
  const place = new Map(ordered.map(({ id }, index) => [id, index]))
  return groups.toSorted((a, b) => (place.get(a.kept.id) ?? 0) - (place.get(b.kept.id) ?? 0))
}

export function rollupList(
  proposals: readonly Rolled[],
  botName: BotName,
  verdict: GoalRollupVerdict | null
): Listed {
  const ordered = rollupOrder(proposals)
  const arranged = verdict && triagedList(ordered, botName, verdict)
  if (arranged) {
    return arranged
  }
  const rows = foldSame(ordered).map((group) => rowOf(group, botName))
  return {
    rows: rows.slice(0, GOAL_LIMITS.rollupVisible),
    more: rows.slice(GOAL_LIMITS.rollupVisible),
    filtered: []
  }
}

const refOf = ({ id, title, botId, assigneeBotId }: Rolled, botName: BotName): GoalRollupRef => ({
  botId,
  botName: botName(botId),
  id,
  title,
  ...(assigneeBotId ? { assignee: { botId: assigneeBotId, botName: botName(assigneeBotId) } } : {})
})
const rowOf = ({ kept, also }: Group<Rolled>, botName: BotName): GoalRollupRow => ({
  ...refOf(kept, botName),
  ...(also.length > 0 ? { also: also.map((proposal) => refOf(proposal, botName)) } : {})
})

function triagedList(
  ordered: readonly Rolled[],
  botName: BotName,
  verdict: GoalRollupVerdict
): Listed | null {
  const reasons = new Map(verdict.filtered.map(({ id, reason }) => [id, reason]))
  const handed = new Set(verdict.handed)
  const grounded = groundedMerges(ordered, verdict)
  const ranks = new Map(grounded.ranked.map((id, index) => [id, index]))
  const merged = new Set(grounded.merged.flatMap(({ also }) => also))
  const rows = foldSame(ordered, grounded.merged).map((group) => {
    const all = [group.kept, ...group.also]
    // A row goes by the best its run said of any of them, so none is put aside with a twin it kept.
    const said = all.filter(({ id }) => !merged.has(id))
    const urgent = all.some(({ urgency }) => urgency === 'urgent')
    return {
      row: rowOf(group, botName),
      // Something urgent is never put aside on a model's word, nor through one it was merged into.
      urgent,
      reason:
        !urgent && said.every(({ id }) => reasons.has(id)) ? reasons.get(group.kept.id) : undefined,
      rank: Math.min(...said.map(({ id }) => ranks.get(id) ?? Infinity)),
      handed: said.some(({ id }) => handed.has(id))
    }
  })
  const open = rows.filter(({ reason }) => reason === undefined)
  const ranked = open.filter(({ rank }) => rank < Infinity).toSorted((a, b) => a.rank - b.rank)
  if (ranked.length === 0) {
    return null
  }
  const first = [
    ...open.filter(({ urgent }) => urgent),
    ...ranked.filter(({ urgent }) => !urgent),
    // Drafted after the run began, so it never saw them.
    ...open.filter((entry) => !entry.handed && !entry.urgent && entry.rank === Infinity)
  ]
  const forgotten = open.filter((entry) => entry.handed && !entry.urgent && entry.rank === Infinity)
  return {
    ...(verdict.summary ? { summary: verdict.summary } : {}),
    rows: first.slice(0, GOAL_LIMITS.rollupVisible).map(({ row }) => row),
    more: [...first.slice(GOAL_LIMITS.rollupVisible), ...forgotten].map(({ row }) => row),
    filtered: rows.flatMap(({ row, reason }) => (reason ? [{ ...row, reason }] : []))
  }
}

/** The briefing with only the proposals it got: one answered meanwhile leaves, and a row whose first
 *  proposal left goes on with the next that says the same. */
export function rollupWith(draft: GoalRollupDraft, taken: ReadonlySet<string>): GoalRollupDraft {
  const left = <T extends GoalRollupRow>(row: T): T[] => {
    const { also = [], botId, botName, id, title, assignee } = row
    const own: GoalRollupRef = { botId, botName, id, title, ...(assignee ? { assignee } : {}) }
    const [kept, ...others] = [own, ...also].filter((ref) => taken.has(ref.id))
    const { also: _also, assignee: _assignee, ...rest } = row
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
