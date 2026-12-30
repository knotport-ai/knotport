// What the host finds out about a draft before the goal store takes it, the same for every way one is made:
// a look's suggestion, a triage run's reply and a bot's own command. Who would do it, what it is about, and
// what is already open anywhere on this computer.
import type { Bot } from '../../../shared/bot-types'
import type { GoalWorkKind } from '../../../shared/bots/bot-goals'
import { suggestionTitleKey } from '../../../shared/bots/bot-look-around'
import { superagentMay } from '../../../shared/bots/chief-of-staff-policy'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { suggestedWork, suggestionSighting, suggestionThing } from '../bot-suggestion-identity'
import { activeWorkKey, type ActiveWork } from './goal-active-work'
import type { CiSightings } from './goal-ci-target'
import { assignmentOf, mayAssign } from './goal-executor'
import type { GoalRefusal } from './goal-findings'
import { pagesOf, type OpenItem } from './goal-open-item'
import { ciTargetsOf, readOpenItems } from './goal-open-work'
import type { GoalDraftFacts } from './goal-proposals'
import { ITEMS_UNREAD } from './goal-work-store'

export type GoalDraftSaid = {
  title: string
  ask: string
  /** The addresses it cites. */
  links: readonly string[]
  /** The bot it names to start on it. */
  assign?: string
  /** What those addresses show, where that was asked already. */
  targets?: CiSightings
}

export type GoalDraftCheck =
  | { ok: true; facts: GoalDraftFacts & Required<Pick<GoalDraftFacts, 'openItems' | 'targets'>> }
  | GoalRefusal

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether a text hands something to this bot: its address, an @mention, or a name of several words said
 *  in full. A one-word name may be any word, so it counts only when addressed. */
function names(text: string, { id, name }: Pick<Bot, 'id' | 'name'>): boolean {
  const full = escaped(name.trim()).replace(/\s+/g, '\\s+')
  const spoken = /\S\s+\S/.test(name.trim()) ? `|(?<!\\w)${full}` : ''
  return new RegExp(
    `(?:(?<!\\w)bot:\\s*["']?(?:${full}|${escaped(id)})|@${full}${spoken})(?!\\w)`,
    'iu'
  ).test(text)
}

/** An item by its number, as this host writes one, as `item:<N>`, or as Chinese names it, simplified or
 *  traditional: the word for an item or a task before the number, or after it with a counter. */
const ITEM_NUMBERED =
  /(?:\bitems?|\u4e8b\u9879|\u4e8b\u9805|\u4efb\u52a1|\u4efb\u52d9)\s*[:#\uff1a\uff03]?\s*#?(\d{1,7})(?!\d)|(?<!\d)(\d{1,7})\s*[\u53f7\u865f]\s*(?:\u4e8b\u9879|\u4e8b\u9805|\u4efb\u52a1|\u4efb\u52d9)/giu

/** Whether a text names another bot's open item. What a draft's own links are about is told apart from the
 *  words, and never by them: this only catches the ones that link nothing. */
export function namesOthersItem(
  text: string,
  bot: Pick<Bot, 'id'>,
  items: readonly OpenItem[]
): boolean {
  const numbers = new Set(
    [...text.matchAll(ITEM_NUMBERED)].map(([, before, after]) => Number(before ?? after))
  )
  return items.some(({ number, botId }) => botId !== bot.id && numbers.has(number))
}

/** A bot proposes what it would do itself. Only the Superagent hands work to others, and it says to whom. */
function handsOver(
  bot: Bot,
  { title, ask }: Pick<GoalDraftSaid, 'title' | 'ask'>,
  bots: readonly Bot[],
  items: readonly OpenItem[]
): string | null {
  if (mayAssign(bot)) {
    return null
  }
  const text = `${title}\n${ask}`
  const other = bots.find((entry) => entry.id !== bot.id && names(text, entry))
  if (other) {
    return `This hands work to ${other.name}, which looks after its own. Propose only what you would do yourself, or leave it out.`
  }
  return namesOthersItem(text, bot, items)
    ? 'That item is another bot’s, which already has it in hand. Leave it out.'
    : null
}

export async function draftFacts(
  runtime: KnotportRuntimeService,
  bot: Bot,
  said: GoalDraftSaid
): Promise<GoalDraftCheck> {
  const bots = runtime.bots.list()
  const assigned = assignmentOf(bot, said.assign, bots)
  if (!assigned.ok) {
    return assigned
  }
  // A draft starts nothing, so one made while they can't be read is only held to every yes there was.
  const openItems = (await readOpenItems(runtime, { ask: true })) ?? ITEMS_UNREAD
  const refusal = handsOver(bot, said, bots, openItems.items)
  return refusal
    ? { ok: false, refusal }
    : {
        ok: true,
        facts: {
          openItems,
          targets: said.targets ?? (await ciTargetsOf(runtime, said.links)),
          ...(assigned.assigneeBotId ? { assigneeBotId: assigned.assigneeBotId } : {})
        }
      }
}

/** What a run is told of work that is already there, so it leaves it where it is. A bot reads what is its
 *  own, and the Superagent everyone's; of another bot's work any other is told only that it is there. */
export function takenRefusal(taken: ActiveWork, bot: Bot, bots: readonly Bot[]): string {
  const own = taken.botId === bot.id
  if (!own && !superagentMay(bot, 'bots')) {
    return 'This is already covered, so your owner needs nothing more from you on it. Leave it out.'
  }
  const whose = own ? 'you' : (bots.find(({ id }) => id === taken.botId)?.name ?? '')
  const title = JSON.stringify(taken.title)
  return taken.underWay
    ? `Already open${taken.itemNumber ? ` as item ${taken.itemNumber}` : ''}, ${title}${whose ? `, with ${whose}` : ''}. It is in hand there, so suggest nothing for it.`
    : `${own ? 'You' : whose || 'Another bot'} already brought this to your owner: ${title}. Don’t suggest it again.`
}

/** The same of open work that may cover it, where nothing proves that it does or does not. Whoever reads both
 *  can tell, so they are told once, and what they say after that counts. */
function besideRefusal(beside: ActiveWork, bot: Bot, bots: readonly Bot[]): string {
  const own = beside.botId === bot.id
  const known = own || superagentMay(bot, 'bots')
  const whose = own ? 'you' : (bots.find(({ id }) => id === beside.botId)?.name ?? '')
  const what = known
    ? `Already open on the same link${beside.itemNumber ? ` as item ${beside.itemNumber}` : ''}, ${JSON.stringify(beside.title)}${whose ? `, with ${whose}` : ''}.`
    : 'Something open is on the same link already.'
  return `${what} Leave this out if that covers it. If yours is other work, send it once more.`
}

const RUNS_KEPT = 50
/** By run, the open work it was told of. */
const told = new Map<string, Set<string>>()

/** What a run is told of open work that may cover what it brings; null once it was told of all of it. */
export function besideOnce(
  sessionId: string,
  beside: readonly ActiveWork[],
  bot: Bot,
  bots: readonly Bot[]
): string | null {
  const known = told.get(sessionId) ?? new Set()
  const fresh = beside.filter((work) => !known.has(activeWorkKey(work)))
  fresh.forEach((work) => known.add(activeWorkKey(work)))
  // Kept newest last, so what is let go is the run told longest ago.
  told.delete(sessionId)
  told.set(sessionId, known)
  const oldest = told.size > RUNS_KEPT ? told.keys().next().value : undefined
  if (oldest !== undefined) {
    told.delete(oldest)
  }
  return fresh[0] ? besideRefusal(fresh[0], bot, bots) : null
}

export type GoalSuggestionSaid = {
  title: string
  ask: string
  link?: string
  assign?: string
  workKind?: GoalWorkKind
  targets?: CiSightings
}

/** A look's suggestion, before it is listed. What is already open, or already in front of the owner, is not
 *  listed again; the link it came with is kept as one more place the same thing was seen. The same
 *  suggestion said again by its own bot is how a look keeps it listed. Whoever calls this has checked the
 *  suggestion itself: from here on it may reach another bot's proposal. */
export async function suggestionFacts(
  runtime: KnotportRuntimeService,
  bot: Bot,
  input: GoalSuggestionSaid,
  /** The look that suggests it. */
  sessionId: string,
  now = Date.now()
): Promise<GoalDraftCheck> {
  const { link, title, ask, assign, targets: known } = input
  const links = link ? [link] : []
  const checked = await draftFacts(runtime, bot, {
    title,
    ask,
    links,
    ...(assign ? { assign } : {}),
    ...(known ? { targets: known } : {})
  })
  if (!checked.ok || !link) {
    return checked
  }
  const { targets, openItems, assigneeBotId } = checked.facts
  const { scopeKey: target, seenAt } = suggestionSighting(link, targets, now)
  const work = {
    ...suggestedWork({ ...input, ...(assigneeBotId ? { assigneeBotId } : {}) }),
    target,
    pages: pagesOf(links),
    seenAt
  }
  const taken = await runtime.goals.activeWork({ ...work, waiting: true }, openItems)
  if (!taken) {
    const beside = await runtime.goals.besideWork(work, openItems)
    const refusal = besideOnce(sessionId, beside, bot, runtime.bots.list())
    return refusal === null ? checked : { ok: false, refusal }
  }
  if (saidAgain(runtime, bot, input, taken)) {
    return checked
  }
  if (taken.proposalId !== null) {
    await runtime.goals.keepProposalLinks(taken.proposalId, [
      { url: link, at: targets[link]?.at ?? null, botId: bot.id }
    ])
  }
  return { ok: false, refusal: takenRefusal(taken, bot, runtime.bots.list()) }
}

function saidAgain(
  runtime: KnotportRuntimeService,
  bot: Bot,
  input: { title: string; link?: string },
  taken: ActiveWork
): boolean {
  const thing = suggestionThing(input)
  return (
    !taken.underWay &&
    taken.botId === bot.id &&
    (suggestionTitleKey(taken.title) === suggestionTitleKey(input.title) ||
      runtime.lookAround
        .get(bot.id)
        .suggestions.some((entry) => entry.status === 'open' && suggestionThing(entry) === thing))
  )
}
