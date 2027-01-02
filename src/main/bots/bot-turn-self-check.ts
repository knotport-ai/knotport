// A bot chat's turn ended: did it leave anything only its owner's attention would find? Any question asked
// in chat alone (each ask on its own: one Needs you item covers only the ask it is about), an item In
// progress or Waiting that nothing will move, or a close whose summary still asks or names a pull request
// the item doesn't link. Pure: the runtime reads the turn and its items, and sends the note as one
// follow-up turn in the same chat.
import { BOT_QUIET_MARKER } from '../../shared/bot-quiet-result'
import { botItemPrRefsInText } from '../../shared/bots/bot-item-pr-refs'
import type { BotItem } from '../../shared/bots/bot-items'
import {
  botOwnerAsksUncovered,
  type BotAskCoverItem
} from '../../shared/bots/bot-owner-ask-coverage'
import {
  botOwnerAskOf,
  botOwnerAsksOf,
  type BotOwnerAsk
} from '../../shared/bots/bot-owner-ask-text'
import { botItemMovesOnItsOwn } from './bot-item-check-back'

export type BotTurnSelfCheckItem = Pick<
  BotItem,
  'number' | 'status' | 'links' | 'lastActivityAt' | 'closedAt'
> & {
  chatId: string
  title?: string
  /** Its open question's words, on a Needs you item. */
  question?: string | null
  /** What its close or last delivery said, for an item closed during the turn. */
  closingText?: string | null
}

export type BotTurnSelfCheckInput = {
  /** The chat whose turn ended. */
  chatId: string
  turnStartedAt: number
  /** The turn's last reply to its owner; null when it said nothing. */
  reply: string | null
  /** The bot's open items, and those it closed lately. */
  items: readonly BotTurnSelfCheckItem[]
}

const inline = (text: string): string => JSON.stringify(text.replace(/\s+/g, ' ').trim())

const PR_NUMBER = /#(\d+)$/

/** A Needs you item as the ask match reads it. */
export function botTurnCoverItem(item: BotTurnSelfCheckItem): BotAskCoverItem {
  return {
    number: item.number,
    prNumbers: item.links.flatMap((link) => {
      const number = link.kind === 'pr' ? PR_NUMBER.exec(link.ref)?.[1] : undefined
      return number ? [Number(number)] : []
    }),
    text: [item.title ?? '', item.question ?? ''].join('\n')
  }
}

/** What the turn's reply asks its owner that no Needs you item covers, each ask on its own. */
export function botTurnUncoveredAsks(input: BotTurnSelfCheckInput): BotOwnerAsk[] {
  const needsYou = input.items.flatMap((item) =>
    item.status === 'needs_you' ? [botTurnCoverItem(item)] : []
  )
  return botOwnerAsksUncovered(botOwnerAsksOf(input.reply), needsYou)
}

/** What to do with an ask the host can only quote: whether the work is the bot's to start or its owner's to
 *  allow is the bot's own judgement, by its standing rules. */
const ASK_BY_YOUR_RULES =
  "by your own rules: reversible work on this machine, or a minor choice, that they let you settle unasked: do it and say so. Anything else (a live or production system, an unapproved push, a message out, a cost, something hard to undo, a choice that is your owner's) is not yours to start: put it on an item as Needs you (`bot item set <n> --status needs-you --intent decision --ask '...'`, adding an item if none fits) and wait for their answer."

/** What to do about an item at work with nobody on it. The host sees only that nothing runs, not what the
 *  work is or whether its owner allowed it, so it never says to start. */
const IDLE_BY_YOUR_RULES =
  'Judge the next step by your own rules and what your owner has approved: deliver it if it is finished, or set Waiting with a wake if something outside holds it. If it needs an approval or authority you do not have, leave the work alone, put it in Needs you with that question and wait for their answer.'

function askLines(asks: readonly BotOwnerAsk[]): string[] {
  if (asks.length === 0) {
    return []
  }
  if (asks.length === 1) {
    return [
      `You asked your owner ${inline(asks[0]!.quote)} in chat only: no Needs you item asks it. Judge it ${ASK_BY_YOUR_RULES}`
    ]
  }
  return [
    `You asked your owner ${asks.length} things in chat that no Needs you item asks: ${asks.map((ask) => inline(ask.quote)).join('; ')}. Judge each on its own, ${ASK_BY_YOUR_RULES}`
  ]
}

const numbers = (items: readonly BotTurnSelfCheckItem[]): string =>
  items.map((item) => item.number).join(', ')

function closeLine(item: BotTurnSelfCheckItem): string | null {
  const text = item.closingText ?? ''
  const ask = botOwnerAskOf(text)
  const linked = new Set(
    item.links.flatMap((link) => (link.kind === 'pr' ? [link.ref.toLowerCase()] : []))
  )
  const unlinked = botItemPrRefsInText(text).filter((ref) => !linked.has(ref.toLowerCase()))
  if (!ask && unlinked.length === 0) {
    return null
  }
  const what = ask
    ? `its summary still asks ${inline(ask.quote)}: reopen it as Needs you with that question`
    : `its summary names ${unlinked.join(', ')}, which it doesn't link: link it (\`bot item link ${item.number} pr:<owner/repo#n>\`) and say where it stands`
  return `Item ${item.number} closed this turn, but ${what}.`
}

/** The follow-up note this turn needs, or null when it left nothing behind. */
export function botTurnSelfCheckNote(input: BotTurnSelfCheckInput): string | null {
  const { chatId, turnStartedAt, items } = input
  const asks = botTurnUncoveredAsks(input)
  // This chat's items, and any other chat's this turn touched.
  const ours = items.filter(
    (item) => item.chatId === chatId || item.lastActivityAt >= turnStartedAt
  )
  const idle = ours.filter((item) => item.status === 'working' && !botItemMovesOnItsOwn(item))
  const unwoken = ours.filter((item) => item.status === 'waiting' && !botItemMovesOnItsOwn(item))
  const closed = ours.filter(
    (item) => item.status === 'done' && item.closedAt !== null && item.closedAt >= turnStartedAt
  )
  const lines = [
    ...askLines(asks),
    ...(idle.length > 0
      ? [
          `${idle.length === 1 ? 'Item' : 'Items'} ${numbers(idle)} ${idle.length === 1 ? 'is' : 'are'} In progress with nothing running. ${IDLE_BY_YOUR_RULES}`
        ]
      : []),
    ...(unwoken.length > 0
      ? [
          `${unwoken.length === 1 ? 'Item' : 'Items'} ${numbers(unwoken)} ${unwoken.length === 1 ? 'is' : 'are'} Waiting with nothing set to wake you: link a wake (\`automations watch-pr --item <n>\` or \`automations create --item <n> --once --by <time>\`), or ask on the item as Needs you if it waits on your owner.`
        ]
      : []),
    ...closed.flatMap((item) => closeLine(item) ?? [])
  ]
  if (lines.length === 0) {
    return null
  }
  return [
    '[Knotport: your turn ended with something only your owner would notice. Settle it now:',
    ...lines.map((line) => `- ${line}`),
    `If it is already handled, reply only ${BOT_QUIET_MARKER}.]`
  ].join('\n')
}
