// What an envoy writes for one turn of a revision 2 discussion: the turn itself, and beside it the
// questions it asks, answers or passes to its owner and the exact draft the owners would sign. Total and
// strict: a response that is anything but well-formed blocks is null, and nothing outside them leaves the host.

export const DISCUSSION_KEY_ACTIONS = [
  'money',
  'external_action',
  'sensitive_commitment',
  'schedule',
  'other'
] as const
export type DiscussionKeyAction = (typeof DISCUSSION_KEY_ACTIONS)[number]

export type DiscussionExchange = {
  /** The turn as people read it. */
  body: string
  /** The exact text the owners sign, or null while there is nothing to sign. */
  finalDraft: string | null
  keyActions: DiscussionKeyAction[]
  summary: string | null
  ask: { question: string; to: 'bot' | 'owner' }[]
  answer: { id: string; answer: string }[]
  escalate: string[]
}

export const DISCUSSION_SUMMARY_MAX_CHARS = 280
export const DISCUSSION_QUESTIONS_PER_TURN = 10
export const DISCUSSION_QUESTION_MAX_CHARS = 1_000
export const DISCUSSION_ANSWER_MAX_CHARS = 4_000
const MAX_RESPONSE_CHARS = 256_000

const BLOCK_PATTERN =
  /<discussion_(reply|final_draft|summary|question|answer|escalate)((?:\s+[a-z_]+\s*=\s*"[^"<>]*")*)\s*>([\s\S]*?)<\/discussion_\1\s*>/gi
const TAG_PATTERN = /<\/?\s*discussion_[a-z_]*\b[^>]*>/gi
const ATTRIBUTE_PATTERN = /([a-z_]+)\s*=\s*"([^"]*)"/gi
const QUESTION_ID_PATTERN = /^q\d{1,3}$/

function attributesOf(raw: string, known: readonly string[]): Map<string, string> | null {
  const attributes = new Map<string, string>()
  for (const [, name, value] of raw.matchAll(ATTRIBUTE_PATTERN)) {
    const key = name!.toLowerCase()
    if (attributes.has(key) || !known.includes(key)) {
      return null
    }
    attributes.set(key, value!.trim())
  }
  return attributes
}

function keyActionsIn(value: string): DiscussionKeyAction[] {
  const words = value
    .split(/[\s,]+/)
    .map((word) => word.toLowerCase())
    .filter((word) => word && word !== 'none')
  // A kind this build does not know still is one: the owner who asked to see those must see it.
  return [
    ...new Set(words.map((word) => DISCUSSION_KEY_ACTIONS.find((kind) => kind === word) ?? 'other'))
  ]
}

const ATTRIBUTES: Record<string, readonly string[]> = {
  reply: [],
  final_draft: ['key_actions'],
  summary: [],
  question: ['to'],
  answer: ['id'],
  escalate: ['id']
}

export function parseDiscussionExchange(response: string): DiscussionExchange | null {
  if (response.length > MAX_RESPONSE_CHARS) {
    return null
  }
  const blocks = [...response.matchAll(BLOCK_PATTERN)]
  // Every tag belongs to a block of its own: this refuses nested, unclosed and unknown ones alike.
  if (
    blocks.length === 0 ||
    (response.match(TAG_PATTERN) ?? []).length !== blocks.length * 2 ||
    blocks.some(([, , , text]) => text!.search(TAG_PATTERN) !== -1)
  ) {
    return null
  }
  const exchange: DiscussionExchange = {
    body: '',
    finalDraft: null,
    keyActions: [],
    summary: null,
    ask: [],
    answer: [],
    escalate: []
  }
  for (const [, tag, rawAttributes, rawText] of blocks) {
    const kind = tag!.toLowerCase()
    const attributes = attributesOf(rawAttributes!, ATTRIBUTES[kind]!)
    const text = rawText!.trim()
    if (!attributes || (!text && kind !== 'escalate')) {
      return null
    }
    switch (kind) {
      case 'reply':
        if (exchange.body) {
          return null
        }
        exchange.body = text
        break
      case 'final_draft':
        if (exchange.finalDraft !== null) {
          return null
        }
        exchange.finalDraft = text
        exchange.keyActions = keyActionsIn(attributes.get('key_actions') ?? '')
        break
      case 'summary':
        if (exchange.summary !== null) {
          return null
        }
        exchange.summary = text.replace(/\s+/g, ' ').slice(0, DISCUSSION_SUMMARY_MAX_CHARS)
        break
      case 'question': {
        const to = attributes.get('to')?.toLowerCase() ?? 'bot'
        if ((to !== 'bot' && to !== 'owner') || text.length > DISCUSSION_QUESTION_MAX_CHARS) {
          return null
        }
        exchange.ask.push({ question: text, to })
        break
      }
      default: {
        const id = attributes.get('id')?.toLowerCase() ?? ''
        if (!QUESTION_ID_PATTERN.test(id) || text.length > DISCUSSION_ANSWER_MAX_CHARS) {
          return null
        }
        if (kind === 'answer') {
          exchange.answer.push({ id, answer: text })
        } else {
          exchange.escalate.push(id)
        }
      }
    }
  }
  if (exchange.ask.length > DISCUSSION_QUESTIONS_PER_TURN) {
    return null
  }
  // A turn always says something people can read, even when all it carries stands beside it.
  exchange.body ||=
    exchange.finalDraft ??
    [
      ...exchange.answer.map(({ answer }) => answer),
      ...exchange.ask.map(({ question }) => question)
    ].join('\n\n')
  return exchange.body ? exchange : null
}

/** Every text of a turn that would reach the other side. */
export function exchangeTexts(exchange: DiscussionExchange): string[] {
  return [
    exchange.body,
    exchange.finalDraft,
    exchange.summary,
    ...exchange.ask.map(({ question }) => question),
    ...exchange.answer.map(({ answer }) => answer)
  ].filter((text): text is string => Boolean(text))
}
