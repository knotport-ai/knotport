// Whether an outgoing discussion turn may leave this computer. Decided from what the host recorded and
// from the text itself; the model's own view of what is sensitive is never an input.
import type { DisclosureReason } from '../../../shared/bots/shared-bot-pending-approvals'
import { findSensitiveText } from '../shared-groups/outbound-reply-sanitizer'
import type { DiscussionLedgerRecord } from './discussion-ledger-table'

/** L0 goes out, L1 waits for the owner, L2 is never sent as written. */
export type DisclosureLevel = 'L0' | 'L1' | 'L2'

export const DISCLOSURE_REASON_TEXT: Record<DisclosureReason, string> = {
  internal_markup: 'internal instructions',
  private_key: 'a private key',
  credential: 'a credential or secret',
  local_path: 'a file path on this computer',
  owner_instructions: 'your private instructions',
  consult_quote: "a long passage copied from another bot's private answer",
  consulted: "a local bot's private answer",
  owner_answer: 'your answer',
  amount: 'an amount of money',
  money_percentage: 'a percentage about money',
  email: 'an email address',
  phone: 'a phone number',
  schedule: 'a deadline, launch or release date',
  path_like: 'text that looks like a path'
}

export type OutgoingClassification = { level: DisclosureLevel; reasons: DisclosureReason[] }

export const CONSULT_QUOTE_WORDS = 25

// The escaped words are the Chinese, Japanese and Korean ones for the English beside them.
const CURRENCY = String.raw`(?:[$\u20AC\u00A3\u00A5\u20A9\u20B9\u20BD]|\b(?:usd|eur|gbp|jpy|cny|rmb|krw|inr|sar|aed|chf|cad|aud)\b)`
const CURRENCY_WORD = String.raw`(?:dollars?|euros?|pounds?|yen|yuan|won|rupees?|riyals?|\u4e07\u5143|\u5143|\u5186|\uc6d0)`
const AMOUNT_PATTERN = new RegExp(
  String.raw`${CURRENCY}\s*\d|\d[\d,.]*\s*(?:k|m|bn?|million|billion)?\s*(?:${CURRENCY}|${CURRENCY_WORD})`,
  'i'
)
const PERCENT = String.raw`\d+(?:\.\d+)?\s*(?:%|\uff05|percent\b)`
// "Rate" alone is any ratio (a refund rate, an error rate), so it counts only when it says whose or of what.
const MONEY_RATE = String.raw`(?:(?:our|my|your|their|his|her|its|interest|tax|vat|commission|loan|mortgage|exchange|royalty|discount|hourly|daily|day|billing|pay|wage)[\s_-]+rates?(?![a-z])|rates?\s+(?:we|i|you|they)\b)`
// A word starts where no letter is before it: "coffee" is not a fee and "accurate" is not a rate.
const MONEY_WORD = String.raw`(?:(?<![a-z])(?:pric(?:e|ing)|cost|fees?(?![a-z])|margin|discount|budget|revenue|profit|salar(?:y|ies)|commission|equity|markup|${MONEY_RATE})|\u4ef7\u683c|\u6210\u672c|\u6298\u6263|\u9884\u7b97|\u5229\u6da6|\u4f63\u91d1)`
const MONEY_PERCENTAGE_PATTERN = new RegExp(
  `${PERCENT}[^.\\n]{0,40}${MONEY_WORD}|${MONEY_WORD}[^.\\n]{0,40}${PERCENT}`,
  'i'
)
const EMAIL_PATTERN = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.\p{L}{2,}/u
const PHONE_PATTERN =
  /(?<![\w.])(?:\+\d[\d\s().-]{7,16}\d|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})(?![\w])/
const DATE = String.raw`(?:\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\bq[1-4]\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\d{1,2}\s*\u6708\s*\d{1,2}\s*[\u65e5\u53f7])`
const SCHEDULE_WORD = String.raw`(?:deadline|launch|release|due|ship(?:ping)?|go-live|\u622a\u6b62|\u53d1\u5e03|\u4e0a\u7ebf)`
const SCHEDULE_PATTERN = new RegExp(
  `${DATE}[^\\n]{0,60}${SCHEDULE_WORD}|${SCHEDULE_WORD}[^\\n]{0,60}${DATE}`,
  'i'
)

/** Reasons that only name a fact. Once everyone in the chat has read it, saying it again reveals nothing;
 *  an amount or a date still can, since repeating the other side's figure may accept it. */
const REPEATABLE_REASONS: ReadonlySet<DisclosureReason> = new Set(['email', 'phone', 'path_like'])

const edgeTrimmed = (value: string): string =>
  value.toLowerCase().replace(/^[^\p{L}\d+(/]+|[^\p{L}\d]+$/gu, '')

/** Whether every value `pattern` finds in `text` is already in what the people here can read. */
function onlyRepeats(text: string, pattern: RegExp, alreadyPublic: readonly string[]): boolean {
  const valuesIn = (source: string): string[] =>
    [...source.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))].map((match) => {
      const start = match.index
      // A route pattern matches only its start, so the value runs on to the next break.
      const rest = /^[^\s"'`<>()]*/.exec(source.slice(start + match[0].length))?.[0] ?? ''
      return edgeTrimmed(match[0] + rest)
    })
  const known = new Set(alreadyPublic.flatMap(valuesIn))
  return valuesIn(text).every((value) => known.has(value))
}

const SOFT_PATTERNS: readonly (readonly [DisclosureReason, RegExp])[] = [
  ['amount', AMOUNT_PATTERN],
  ['money_percentage', MONEY_PERCENTAGE_PATTERN],
  ['email', EMAIL_PATTERN],
  ['phone', PHONE_PATTERN],
  ['schedule', SCHEDULE_PATTERN],
  // A web route and a path under an unusual folder look the same; the owner can tell.
  ['path_like', /(?:^|[^\w/.:~\\-])\/[\w.@~+-]+\/[\w.@~+-]/m]
]

// Scripts written without spaces count each character, so a copied passage is found there too.
export function wordsOf(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{M}\p{N}]+/gu) ?? []
  )
}

function quotesAnswer(text: string, answers: readonly string[]): boolean {
  const words = wordsOf(text)
  if (words.length < CONSULT_QUOTE_WORDS) {
    return false
  }
  const runs = new Set<string>()
  for (let start = 0; start + CONSULT_QUOTE_WORDS <= words.length; start += 1) {
    runs.add(words.slice(start, start + CONSULT_QUOTE_WORDS).join(' '))
  }
  return answers.some((answer) => {
    const from = wordsOf(answer)
    for (let start = 0; start + CONSULT_QUOTE_WORDS <= from.length; start += 1) {
      if (runs.has(from.slice(start, start + CONSULT_QUOTE_WORDS).join(' '))) {
        return true
      }
    }
    return false
  })
}

/** Private instructions the envoy was given, which no turn may repeat. */
export function privateInstructionsOf(ledger: readonly DiscussionLedgerRecord[]): string | null {
  const notes = ledger.flatMap((record) =>
    record.kind === 'consent'
      ? [record.brief, record.guidance].filter((note) => note !== undefined)
      : []
  )
  return notes.join('\n').trim() || null
}

/** Once a consultation or the owner's answer entered the envoy's context, any later turn may carry it, so
 *  the whole rest of the discussion waits for the owner. */
export function isPrivatelyInformed(ledger: readonly DiscussionLedgerRecord[]): boolean {
  return ledger.some(
    (record) =>
      record.kind === 'owner_answer' || (record.kind === 'consult' && record.outcome === 'answered')
  )
}

const COMMITMENT_REASONS: ReadonlySet<DisclosureReason> = new Set([
  'amount',
  'money_percentage',
  'schedule'
])

/** Whether a conclusion names money or a date, which both owners approve whatever the bots say of it. */
export function namesCommitment({ reasons }: OutgoingClassification): boolean {
  return reasons.some((reason) => COMMITMENT_REASONS.has(reason))
}

export function classifyOutgoing(args: {
  text: string
  ledger: readonly DiscussionLedgerRecord[]
  /** The topic and the turns the people in the chat can already read. */
  alreadyPublic?: readonly string[]
}): OutgoingClassification {
  const { text, ledger, alreadyPublic = [] } = args
  const answers = ledger.flatMap((record) => (record.kind === 'consult' ? [record.answer] : []))
  const blocked: DisclosureReason[] = findSensitiveText(text, {
    ownerGuidance: privateInstructionsOf(ledger)
  })
  if (quotesAnswer(text, answers)) {
    blocked.push('consult_quote')
  }
  if (blocked.length > 0) {
    return { level: 'L2', reasons: blocked }
  }
  const reasons: DisclosureReason[] = []
  if (ledger.some((record) => record.kind === 'consult' && record.outcome === 'answered')) {
    reasons.push('consulted')
  }
  if (ledger.some((record) => record.kind === 'owner_answer')) {
    reasons.push('owner_answer')
  }
  for (const [reason, pattern] of SOFT_PATTERNS) {
    if (
      pattern.test(text) &&
      !(REPEATABLE_REASONS.has(reason) && onlyRepeats(text, pattern, alreadyPublic))
    ) {
      reasons.push(reason)
    }
  }
  return { level: reasons.length > 0 ? 'L1' : 'L0', reasons }
}
