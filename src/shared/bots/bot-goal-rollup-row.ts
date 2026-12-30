// How the proposals a briefing names stand now, for every client that draws one.
import type { GoalRollupRef, GoalRollupRow } from './bot-goal-rollup-cards'
import type { GoalProposalView } from './bot-goal-views'

/** What drawing a card reads of a proposal. */
export type BriefedProposal = Pick<
  GoalProposalView,
  'id' | 'state' | 'item' | 'rollupId' | 'mergedInto' | 'snoozedUntil'
>

const started = (proposal: BriefedProposal | undefined): boolean =>
  proposal?.state === 'accepted' || proposal?.state === 'done'

/** The item to open for a proposal that ended: the one its work is in, under the bot that does it, or the
 *  one that was already about the same. Null for one that still waits, never ran, or has no item yet. */
export function proposalItemAt(
  {
    state,
    start,
    itemUid,
    assigneeBotId,
    coveredBy
  }: Pick<GoalProposalView, 'state' | 'start' | 'itemUid' | 'assigneeBotId' | 'coveredBy'>,
  /** The bot that proposed it. */
  botId: string
): { botId: string; itemUid: string } | null {
  if (coveredBy) {
    return coveredBy
  }
  return (state === 'accepted' || state === 'done') && start === undefined && itemUid !== null
    ? { botId: assigneeBotId ?? botId, itemUid }
    : null
}

/** By bot, the ids to read, in one string that stays the same while they do. */
export function proposalIdsByBot(refs: readonly Pick<GoalRollupRef, 'botId' | 'id'>[]): string {
  const ids: Record<string, string[]> = {}
  for (const { botId, id } of refs) {
    ;(ids[botId] ??= []).push(id)
  }
  return JSON.stringify(Object.entries(ids))
}

/** What one bot answered for the ids asked of it, and the connection it was asked `on`. */
export type BotProposalsRead<P, C> = {
  proposals: readonly P[]
  /** The ids it has no proposal for. */
  missing: readonly string[]
  /** It could not be asked; what was read before still shows. */
  failed: boolean
  on: C
}

/** Which of the proposals `asked` for (`proposalIdsByBot`) can't be vouched for: their bot was not read
 *  on this connection, or its answer left them out without saying they are gone. `failed` when a read
 *  that could have told did not, rather than one still on its way. */
export function unreadProposals<C>(
  asked: string,
  byBot: Readonly<Record<string, BotProposalsRead<{ id: string }, C>>>,
  on: C
): { unread: ReadonlySet<string>; failed: boolean } {
  const unread = new Set<string>()
  let failed = false
  const wanted: [string, string[]][] = JSON.parse(asked)
  for (const [botId, ids] of wanted) {
    const read = byBot[botId]
    const answers = read && !read.failed && read.on === on
    const told = new Set(answers ? [...read.proposals.map(({ id }) => id), ...read.missing] : [])
    const left = ids.filter((id) => !told.has(id))
    left.forEach((id) => unread.add(id))
    failed ||= read !== undefined && (read.failed || (read.on === on && left.length > 0))
  }
  return { unread, failed }
}

/** When a proposal its owner put off comes back; null while it isn't. */
export function proposalSnoozedUntil(
  { item, snoozedUntil }: Pick<BriefedProposal, 'item' | 'snoozedUntil'>,
  now: number
): number | null {
  const until = item?.snoozedUntil ?? snoozedUntil ?? null
  return until !== null && until > now ? until : null
}

/** It waits for an answer on this card, which only the briefing that has it now can take: one that went
 *  back to its own bot is answered there, and one a later briefing lists is answered on that card. A
 *  snoozed one can still be decided early. */
export const waitsInBriefing = (
  { state, rollupId }: Pick<BriefedProposal, 'state' | 'rollupId'>,
  cardRollupId: string
): boolean => state === 'presented' && rollupId === cardRollupId

export type GoalRollupRowState<P> = {
  /** The one the row shows and answers. */
  lead: GoalRollupRef
  /** Undefined until it is read, and once its host no longer keeps it. */
  proposal: P | undefined
  /** The ones the same answer goes to: other bots' that wait here with it. */
  others: GoalRollupRef[]
  /** Other bots' that an answer here does not touch: they ended, or wait somewhere else now. */
  apart: { ref: GoalRollupRef; proposal: P }[]
  /** How each of the row stands was read, so an answer reaches just what the row says. */
  known: boolean
}

/** The host's own rule: an answer reaches those in the same briefing that it shows as one thing. */
const shownAs = ({ id, mergedInto }: BriefedProposal): string => mergedInto ?? id

const NONE: ReadonlySet<string> = new Set()

/** Which of the bots that proposed one thing a row stands for now: the one its owner chose, else the
 *  first still waiting, else the one that was taken up. `unread` has the proposals whose standing
 *  could not be read, or has not been yet; one that is neither there nor in `read` is no longer kept. */
export function goalRollupRowState<P extends BriefedProposal>(
  { also = [], ...kept }: GoalRollupRow,
  rollupId: string,
  read: ReadonlyMap<string, P>,
  { chosen = null, unread = NONE }: { chosen?: string | null; unread?: ReadonlySet<string> } = {}
): GoalRollupRowState<P> {
  const refs: GoalRollupRef[] = [kept, ...also]
  const waiting = refs.filter(({ id }) => {
    const proposal = read.get(id)
    return proposal !== undefined && waitsInBriefing(proposal, rollupId)
  })
  const lead =
    waiting.find(({ id }) => id === chosen) ??
    waiting[0] ??
    refs.find(({ id }) => started(read.get(id))) ??
    kept
  const proposal = read.get(lead.id)
  const goesWith = (ref: GoalRollupRef): boolean => {
    const mate = read.get(ref.id)
    return mate
      ? waiting.includes(ref) && proposal !== undefined && shownAs(mate) === shownAs(proposal)
      : unread.has(ref.id)
  }
  const mates = refs.filter((ref) => ref !== lead)
  return {
    lead,
    proposal,
    others: mates.filter(goesWith),
    apart: mates.flatMap((ref) => {
      const mate = read.get(ref.id)
      return mate && !goesWith(ref) ? [{ ref, proposal: mate }] : []
    }),
    known: refs.every(({ id }) => !unread.has(id))
  }
}
