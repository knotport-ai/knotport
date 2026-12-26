// Questions a bot asked its owner in chat alone, as the turn's self-check found them: the chat's next owner
// turn is reminded to put each still unasked on an item as Needs you. Each is matched on its own, as the
// self-check matches them: a Needs you item covers only the ask it names or is about.
import { BoundedMap } from '../../shared/collections/bounded-map'
import { isKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address'
import {
  botOwnerAsksUncovered,
  type BotAskCoverItem
} from '../../shared/bots/bot-owner-ask-coverage'
import type { BotOwnerAsk } from '../../shared/bots/bot-owner-ask-text'
import { canonicalKnotportSessionId } from '../runtime/orchestration/addressing/session-lineage/canonical-knotport-session-id'
import type { BotNeedsYouItem, BotTurnNote } from './bot-active-work'
import { BOT_KNOTPORT_CLI } from './bot-knotport-cli'

const unanswered = new BoundedMap<string, readonly BotOwnerAsk[]>({ maxEntries: 500 })

const chatRoot = (sessionId: string): string =>
  isKnotportSessionId(sessionId) ? canonicalKnotportSessionId(sessionId) : sessionId

/** The self-check found `asks` asked in this chat with no item asking them. */
export function noteBotUnansweredQuestion(sessionId: string, asks: readonly BotOwnerAsk[]): void {
  unanswered.set(chatRoot(sessionId), asks)
}

/** A Needs you row as the ask match reads it: its number and its line (title and question). */
function coverItem(item: BotNeedsYouItem): BotAskCoverItem {
  return { number: item.number, prNumbers: [], text: item.line }
}

/** The note for the chat's next owner turn, or null; given once, or dropped once items ask them all. */
export function botUnansweredQuestionNote(
  sessionId: string,
  needsYou: readonly BotNeedsYouItem[] | undefined
): BotTurnNote | null {
  const root = chatRoot(sessionId)
  const asked = unanswered.get(root)
  if (!asked) {
    return null
  }
  const open = botOwnerAsksUncovered(asked, (needsYou ?? []).map(coverItem))
  if (open.length === 0) {
    unanswered.delete(root)
    return null
  }
  const quotes = open.map((ask) => JSON.stringify(ask.quote)).join('; ')
  const which = open.length === 1 ? 'no item asks it' : 'no item asks them'
  return {
    text: `[Knotport: you asked your owner ${quotes} in this chat, and ${which}. If your owner's message settles it, carry on. If it still matters and is theirs to decide, put it on an item as Needs you: ${BOT_KNOTPORT_CLI} bot item set <n> --status needs-you --intent <verify|decision> --comment '<context>' --ask '<question>', adding an item if none fits.]`,
    given: () => unanswered.delete(root)
  }
}
