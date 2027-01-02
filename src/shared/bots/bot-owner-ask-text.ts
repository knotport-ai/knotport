// What a bot's own words ask its owner, read from a reply or a delivery summary: every decision, approval
// or review it asks for, and each choice of a decision list on its own. It reads only that something was
// asked, never whether the work is safe to start: that is the bot's to judge. Code, quotes, link targets,
// headings and polite closings never count, nor does a question that asks the owner nothing (a research
// question in a report).
import recognition from '../i18n/locales/input-recognition-zh.json'
import { botProse } from './bot-readable-text'

export type BotOwnerAsk = {
  /** The asking sentence, or the decision list's choice, trimmed to one line. */
  quote: string
  /** Items it names (`item 42`, `[title](item:42)`). */
  items: number[]
  /** Numbers it names as `#n`: an item or a pull request. */
  hashes: number[]
}

const ZH = recognition.botOwnerAsk

/** An offer that waits for the owner's word, with or without a question mark. It marks the sentence as an
 *  ask like the others below, and says nothing of whether the work is safe to start. */
const START_PERMISSION = new RegExp(
  String.raw`\b(?:should\s+I\s+(?:start|fix|go\s+ahead|proceed|begin|implement|do\s+(?:it|that|this)|try)|shall\s+I|(?:do\s+you\s+)?want\s+me\s+to|would\s+you\s+like\s+me\s+to|let\s+me\s+know\s+if\s+(?:you\s+want|I\s+should)|say\s+(?:the\s+word|go)|reply\s+["'\u201c]?[\w-]+["'\u201d]?\s+(?:and|to\s+have)\s+I)\b|${ZH.startPermission}`,
  'i'
)
const DECISION = new RegExp(
  String.raw`\b(?:which\s+(?:one|option|approach|way)|do\s+you\s+(?:want|prefer)|(?:your|the\s+owner['\u2019]s)\s+call|you\s+(?:decide|choose|pick)|(?:need|waiting\s+(?:for|on))\s+your\s+(?:decision|approval|go[- ]ahead|review|sign[- ]off|verdict)|ok(?:ay)?\s+to\s+(?:merge|push|ship|deploy|proceed)|please\s+(?:review|verify|check|test|take\s+a\s+look)|(?:ready|up)\s+for\s+your\s+(?:review|check|approval)|(?:awaiting|waiting\s+for|pending)\s+(?:your|owner)\s+(?:review|approval|check|verification))\b|${ZH.decision}`,
  'i'
)
const QUESTION_END = /[?\uFF1F]\s*["'\u201d\u300d)]*\s*$/
/** A question put to the reader: addressed to them, offering the writer's work, a yes-or-no one, a gated
 *  step put as a question ("Merge #77 now?") or a choice between two. */
const OWNER_CUE = new RegExp(
  String.raw`\b(?:you|your|I|I['\u2019](?:m|ll)|me|we|shall|should|ok(?:ay)?)\b|^\s*(?:does|do|is|are|can|could|would|will|did|has|have|good|ready|any\s+objections?|merge|push|ship|deploy|publish|release|land)\b|\b\w+,?\s+or\s+\w+\s*[?\uFF1F]|${ZH.ownerAddress}`,
  'i'
)
const POLITE = new RegExp(
  String.raw`^(?:let\s+me\s+know\s+if\s+(?:you\s+(?:have|need|want)\s+(?:any|anything)|there(?:['\u2019]s|\s+is)\s+anything)|(?:any|other)\s+(?:questions|thoughts)\b|hope\s+(?:this|that)\s+helps|feel\s+free\s+to|happy\s+to\s+help)|${ZH.politeClosing}`,
  'i'
)
const DECIDE_HEADER = /[:\uFF1A]\s*$/
const LIST_ITEM = /^\s*(?:[-*+\u2022]|\d{1,2}[.)\u3001])\s+/
const HEADING = /^\s*#{1,6}\s/

/** How much of a reply's end may still hold its asks. */
const TAIL_CHARS = 4_000
const QUOTE_CHARS = 160
const MAX_ASKS = 8

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])(?=\s|$)|(?<=[\u3002\uFF01\uFF1F])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

const cleaned = (text: string): string =>
  text
    .replace(LIST_ITEM, '')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Whether `sentence` asks its owner something. */
function asksOwner(sentence: string): boolean {
  const text = cleaned(sentence)
  if (!text || POLITE.test(text)) {
    return false
  }
  return (
    START_PERMISSION.test(text) ||
    DECISION.test(text) ||
    (QUESTION_END.test(text) && OWNER_CUE.test(text))
  )
}

function refsOf(text: string): Pick<BotOwnerAsk, 'items' | 'hashes'> {
  const numbers = (pattern: RegExp) => [...text.matchAll(pattern)].map((match) => Number(match[1]))
  return {
    items: [...new Set(numbers(/\bitem\s*#?(\d+)\b/gi))],
    hashes: [...new Set(numbers(/(?<![\w/])#(\d+)\b/g))]
  }
}

function ask(text: string): BotOwnerAsk {
  return { quote: cleaned(text).slice(0, QUOTE_CHARS), ...refsOf(text) }
}

type Unit = { kind: 'line' | 'item' | 'gap' | 'heading'; text: string }

/** List items (their continuation lines with them), other lines, blank lines and headings. */
function unitsOf(text: string): Unit[] {
  const units: Unit[] = []
  for (const line of text.split('\n')) {
    const last = units.at(-1)
    if (!line.trim()) {
      units.push({ kind: 'gap', text: '' })
    } else if (HEADING.test(line)) {
      units.push({ kind: 'heading', text: '' })
    } else if (LIST_ITEM.test(line)) {
      units.push({ kind: 'item', text: line })
    } else if (last?.kind === 'item' && /^\s{2,}\S/.test(line)) {
      last.text = `${last.text} ${line.trim()}`
    } else {
      units.push({ kind: 'line', text: line })
    }
  }
  return units
}

/** Every distinct ask in `text`, in order; empty when it asks nothing. */
export function botOwnerAsksOf(text: string | null | undefined): BotOwnerAsk[] {
  const asks: BotOwnerAsk[] = []
  // A sentence asking for a decision that ends in a colon opens a list whose every item is a choice;
  // with no list after it, it is an ask of its own.
  let header: BotOwnerAsk | null = null
  let choices = false
  for (const unit of unitsOf(botProse(text ?? '').slice(-TAIL_CHARS))) {
    if (unit.kind === 'gap') {
      continue
    }
    if (unit.kind === 'item' && (header || choices)) {
      header = null
      choices = true
      asks.push(ask(unit.text))
      continue
    }
    if (header) {
      asks.push(header)
      header = null
    }
    choices = false
    const found = sentences(unit.text)
    for (const [index, sentence] of found.entries()) {
      if (!asksOwner(sentence)) {
        continue
      }
      if (index === found.length - 1 && DECIDE_HEADER.test(sentence)) {
        header = ask(sentence)
      } else {
        asks.push(ask(sentence))
      }
    }
  }
  if (header) {
    asks.push(header)
  }
  const distinct = new Map(asks.map((entry) => [entry.quote, entry]))
  return [...distinct.values()].slice(-MAX_ASKS)
}

/** The last ask in `text`; null when it asks nothing. */
export function botOwnerAskOf(text: string | null | undefined): BotOwnerAsk | null {
  return botOwnerAsksOf(text).at(-1) ?? null
}
