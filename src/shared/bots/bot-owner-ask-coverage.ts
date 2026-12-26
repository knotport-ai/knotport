// Whether an open Needs you item already asks the owner what a bot asked in chat: one ask at a time, by the
// item it names, a pull request the item links, or enough of the same words in the item's title and
// question. A term written across scripts (a Latin word beside a CJK pair, as in "CI config" written
// half in Chinese) counts as a word of its own besides its halves, so the same term in both settles the
// match, and one half alone does not. An unrelated Needs you item, however new, covers nothing.
import recognition from '../i18n/locales/input-recognition-zh.json'
import type { BotOwnerAsk } from './bot-owner-ask-text'

/** A Needs you item as the match reads it. */
export type BotAskCoverItem = {
  number: number
  /** Numbers of the pull requests it links. */
  prNumbers: readonly number[]
  /** Its title and its open question. */
  text: string
}

/** Two-character CJK pairs that carry no topic. */
const CJK_FILLER = new Set(recognition.botOwnerAsk.topicFiller.split(' '))
const WORD_FILLER = new Set(
  'the and for you your with this that should want what which would could will can now then from into have has not are was were its our out any all one two let know need needs please item items about before after merge push asks pr prs ok'.split(
    ' '
  )
)
/** The CJK pair right before a Latin word, or right after it, with at most one space between. */
const PAIR_BEFORE = /([\u3400-\u9fff]{2})\s?$/
const PAIR_AFTER = /^\s?([\u3400-\u9fff]{2})/

/** A Latin word that names a topic: three letters or more, or a capitalized pair such as `CI` or `UI`. */
function topicWord(word: string): string | null {
  const lower = word.toLowerCase()
  const named = lower.length >= 3 || /^[A-Z][A-Z0-9]$/.test(word)
  return named && !WORD_FILLER.has(lower) ? lower : null
}

function tokens(text: string): Set<string> {
  const found = new Set<string>()
  for (const match of text.matchAll(/[A-Za-z][\w-]*/g)) {
    const topic = topicWord(match[0])
    if (!topic) {
      continue
    }
    found.add(topic)
    const end = match.index + match[0].length
    const before = PAIR_BEFORE.exec(text.slice(Math.max(0, match.index - 3), match.index))?.[1]
    const after = PAIR_AFTER.exec(text.slice(end, end + 3))?.[1]
    for (const pair of [before, after]) {
      if (pair && !CJK_FILLER.has(pair)) {
        found.add(`${topic} ${pair}`)
      }
    }
  }
  for (const [run] of text.matchAll(/[\u3400-\u9fff]{2,}/g)) {
    for (let index = 0; index + 2 <= run.length; index++) {
      const pair = run.slice(index, index + 2)
      if (!CJK_FILLER.has(pair)) {
        found.add(pair)
      }
    }
  }
  return found
}

function sharesTopic(ask: BotOwnerAsk, item: BotAskCoverItem): boolean {
  const asked = tokens(ask.quote)
  const held = tokens(item.text)
  let shared = 0
  for (const token of asked) {
    shared += held.has(token) ? 1 : 0
  }
  return shared >= 3 || (shared >= 2 && shared / Math.max(1, held.size) >= 0.34)
}

/** The ask names this item, a pull request it links, or shares its topic. */
export function botOwnerAskCoveredBy(ask: BotOwnerAsk, item: BotAskCoverItem): boolean {
  if (ask.items.includes(item.number) || ask.hashes.includes(item.number)) {
    return true
  }
  if (item.prNumbers.some((pr) => ask.hashes.includes(pr))) {
    return true
  }
  // An ask naming other items or pull requests is about those, whatever words it shares.
  return ask.items.length === 0 && ask.hashes.length === 0 && sharesTopic(ask, item)
}

/** The asks no Needs you item covers, in order. */
export function botOwnerAsksUncovered(
  asks: readonly BotOwnerAsk[],
  needsYou: readonly BotAskCoverItem[]
): BotOwnerAsk[] {
  return asks.filter((ask) => !needsYou.some((item) => botOwnerAskCoveredBy(ask, item)))
}
