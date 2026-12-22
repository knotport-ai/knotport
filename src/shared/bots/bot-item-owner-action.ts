import type { BotItemDeliveryRevisionMark } from './bot-item-delivery-revision'
import recognition from '../i18n/locales/input-recognition-zh.json'
// Owner-action classification and display helpers for Needs you bot items.
// Explicit intent (`verify` | `decision`) always wins; identifiable legacy asks infer intent from
// options and wording; ambiguous legacy asks return `intent: null` to avoid misleading labels.
import { markdownPlainLine } from '../markdown/markdown-plain-line'
import { classifyOptions, inferIntentFromText } from './bot-item-owner-action-cues'

export const BOT_ITEM_OWNER_ACTION_KINDS = ['verify', 'decision'] as const
export type BotItemOwnerActionKind = (typeof BOT_ITEM_OWNER_ACTION_KINDS)[number]

export type BotItemOwnerAction = {
  intent: BotItemOwnerActionKind | null
  detail: string
  /** A delivery for the owner's acceptance: its label reads "Ready for your acceptance". */
  delivery?: true
}

export type BotItemQuestionViewBase = {
  eventId: string
  text: string
  gist?: string
  intent?: BotItemOwnerActionKind
  /** The ask is a delivery (`bot item deliver`): Accept closes the item. */
  delivery?: true
  /** A delivery's revision and how far its work got, from hosts with `bots.item-acceptance.v2`. */
  revision?: BotItemDeliveryRevisionMark
}

export type BotItemOwnerActionDecision = {
  line?: number
  question: string
  replies: readonly { label: string }[]
}

export type BotItemOwnerActionInput = {
  explicitIntent?: unknown
  context?: string | null
  decisions?: readonly BotItemOwnerActionDecision[] | null
  text?: string | null
}

type Translate = (key: string, fallback: string, values?: Record<string, unknown>) => string

export function parseBotItemOwnerActionKind(value: unknown): BotItemOwnerActionKind | null {
  return value === 'verify' || value === 'decision' ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function botItemExplicitIntentOf(
  data: Record<string, unknown>
): BotItemOwnerActionKind | null {
  const askObj = isRecord(data.ask) ? data.ask : null
  return parseBotItemOwnerActionKind(askObj?.intent) ?? parseBotItemOwnerActionKind(data.intent)
}

function firstPlainLine(text: string | null | undefined): string {
  if (!text) {
    return ''
  }
  for (const line of text.split('\n')) {
    const plain = markdownPlainLine(line)
    if (plain) {
      return plain
    }
  }
  return ''
}

function firstQuestionLine(text: string | null | undefined): string {
  if (!text) {
    return ''
  }
  for (const line of text.split('\n')) {
    const plain = markdownPlainLine(line)
    if (plain && /[?\uFF1F]\s*$/.test(plain)) {
      return plain
    }
  }
  return ''
}

const LEADING_INTENT_PREFIX = new RegExp(
  String.raw`^(?:ready\s+for\s+verification|decision\s+needed|${recognition.botOwnerAction.leadingIntent})\s*[:\uFF1A\u00B7\u2014-]\s*`,
  'i'
)
const BULLET_OPTION_LINE = /^\s*-\s+(.+)$/

function cleanDetail(line: string): string {
  return line.replace(LEADING_INTENT_PREFIX, '').trim()
}

// Legacy chat notes store `botItemAskText` in `entry.text`, where options render as `   - Label`.
function extractLegacyBulletOptions(text: string): { contextLines: string[]; options: string[] } {
  const contextLines: string[] = []
  const options: string[] = []
  for (const raw of text.split('\n')) {
    const bullet = BULLET_OPTION_LINE.exec(raw)
    if (bullet) {
      const label = bullet[1]!
        .replace(/\s*\(recommended\)/i, '')
        .split(/\s*:\s+/)[0]!
        .trim()
      if (label) {
        options.push(label)
      }
    } else if (raw.trim()) {
      contextLines.push(raw.trim())
    }
  }
  return { contextLines, options }
}

const GENERIC_VERIFY_PROMPT = new RegExp(
  String.raw`^(?:does\s+(?:it|this)\s+(?:pass(?:\s+verification)?|work|look\s+(?:good|right|ok|okay))|looks?\s+(?:good|right|ok|okay)|verified|pass(?:\s+verification)?|pass\s+or\s+(?:needs?\s+)?changes?|ready\s+to\s+close|did\s+(?:it|this)\s+pass|${recognition.botOwnerAction.genericVerifyPrompt})\s*[?\uFF1F]?$`,
  'i'
)

export function isGenericBotItemVerifyPrompt(text: string): boolean {
  return GENERIC_VERIFY_PROMPT.test(text.trim())
}

/** Classifies an owner-action request and resolves its concrete check or actual question. */
export function resolveBotItemOwnerAction(input: BotItemOwnerActionInput): BotItemOwnerAction {
  const decisions = input.decisions ?? []
  const rawContext = input.context?.trim() ?? ''
  const rawText = input.text?.trim() ?? ''
  const legacyBullets =
    decisions.length === 0 && rawText ? extractLegacyBulletOptions(rawText) : null
  const promptLines = decisions.map((decision) => firstPlainLine(decision.question)).filter(Boolean)
  const firstPrompt = promptLines[0] ?? ''
  const contextGist = firstPlainLine(rawContext)
  const textGist = firstPlainLine(rawText)

  let intent = parseBotItemOwnerActionKind(input.explicitIntent)
  if (intent === null) {
    if (decisions.length > 0) {
      const kinds = decisions.map((d) => classifyOptions(d.replies.map((reply) => reply.label)))
      intent = kinds.some((k) => k === 'auth' || k === 'choice')
        ? 'decision'
        : kinds.every((k) => k === 'verify')
          ? 'verify'
          : inferIntentFromText(
              promptLines.join('\n'),
              rawContext,
              decisions.every((d) => d.replies.length === 0)
            )
    } else if (legacyBullets && legacyBullets.options.length > 0) {
      const kind = classifyOptions(legacyBullets.options)
      intent =
        kind === 'auth' || kind === 'choice'
          ? 'decision'
          : kind === 'verify'
            ? 'verify'
            : inferIntentFromText(legacyBullets.contextLines.join('\n'), rawContext, false)
    } else {
      intent = inferIntentFromText(rawText, rawContext, true)
    }
  }

  let detail = firstPrompt || contextGist || textGist
  if (intent === 'verify') {
    const pick =
      firstPrompt && !isGenericBotItemVerifyPrompt(firstPrompt)
        ? firstPrompt
        : contextGist || firstPrompt || textGist
    detail = cleanDetail(pick)
  } else if (intent === 'decision') {
    const pick =
      firstPrompt || firstQuestionLine(rawContext) || firstQuestionLine(rawText) || detail
    detail = cleanDetail(pick)
  }

  return { intent, detail }
}

export function resolveBotItemOwnerActionFromQuestion(question: {
  text: string
  gist?: string
  decisions?: readonly BotItemOwnerActionDecision[]
  intent?: BotItemOwnerActionKind
  delivery?: true
}): BotItemOwnerAction {
  const first = question.decisions?.[0]
  const delivery = question.delivery ? { delivery: true as const } : {}
  // Partial views already carry the whole ask's classification, including an unknown kind.
  if (first?.line !== undefined) {
    return { intent: question.intent ?? null, detail: firstPlainLine(first.question), ...delivery }
  }
  return {
    ...resolveBotItemOwnerAction({
      explicitIntent: question.intent,
      context: question.gist,
      decisions: question.decisions,
      text: question.text
    }),
    ...delivery
  }
}

export function resolveBotItemOwnerActionFromEventData(
  data: Record<string, unknown>
): BotItemOwnerAction {
  const askObj = isRecord(data.ask) ? data.ask : null
  const rawQuestions = Array.isArray(askObj?.questions) ? askObj.questions : null
  const decisions: BotItemOwnerActionDecision[] = rawQuestions
    ? rawQuestions.flatMap((entry) => {
        if (!isRecord(entry) || typeof entry.prompt !== 'string' || !entry.prompt.trim()) {
          return []
        }
        const options = Array.isArray(entry.options)
          ? entry.options.flatMap((option) =>
              isRecord(option) && typeof option.label === 'string' ? [{ label: option.label }] : []
            )
          : []
        return [{ question: entry.prompt, replies: options }]
      })
    : []
  return {
    ...resolveBotItemOwnerAction({
      explicitIntent: botItemExplicitIntentOf(data),
      context: typeof askObj?.context === 'string' ? askObj.context : undefined,
      decisions,
      text: typeof data.text === 'string' ? data.text : undefined
    }),
    ...(askObj?.delivery === true ? { delivery: true as const } : {})
  }
}

/** Whether a question comment's ask is a delivery for the owner's acceptance. */
export function botItemAskIsDelivery(data: Record<string, unknown>): boolean {
  return isRecord(data.ask) && data.ask.delivery === true
}

/** A delivery handed over without asking (`bots.item-quiet-delivery.v1`): the host marks the comment itself,
 *  since it carries no ask. */
export function botItemIsQuietDelivery(data: Record<string, unknown>): boolean {
  return data.delivery === true && !isRecord(data.ask)
}

/** Whether a bot's comment is a delivery, one that asks for acceptance or a quiet one. */
export function botItemIsDelivery(data: Record<string, unknown>): boolean {
  return botItemAskIsDelivery(data) || botItemIsQuietDelivery(data)
}

/** The intent a Needs you write without `--intent` stores: its ask or comment read the way views
 *  read it, so the item list, its chat card and notifications agree; null when it can't tell. */
export function inferBotItemWriteIntent(input: {
  ask?: unknown
  comment?: string
}): BotItemOwnerActionKind | null {
  return resolveBotItemOwnerActionFromEventData({
    ...(input.ask ? { ask: input.ask } : {}),
    ...(input.comment ? { text: input.comment } : {})
  }).intent
}

export function resolveBotItemOwnerActionFromNote(input: {
  explicitIntent?: unknown
  questionText?: string | null
  fullText?: string | null
}): BotItemOwnerAction {
  const questionLines = (input.questionText ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const legacyBullets = input.fullText ? extractLegacyBulletOptions(input.fullText) : null
  const explicit = parseBotItemOwnerActionKind(input.explicitIntent)
  if (questionLines.length > 0 && legacyBullets) {
    const questionSet = new Set(questionLines)
    const contextLines = legacyBullets.contextLines.filter(
      (line) => !questionSet.has(line.replace(/^\d+\.\s+/, '').trim())
    )
    const decisions: BotItemOwnerActionDecision[] =
      questionLines.length === 1
        ? [
            {
              question: questionLines[0]!,
              replies: legacyBullets.options.map((label) => ({ label }))
            }
          ]
        : questionLines.map((question) => ({ question, replies: [] }))
    const resolved = resolveBotItemOwnerAction({
      explicitIntent: explicit,
      context: contextLines.join('\n') || undefined,
      decisions,
      text: input.fullText
    })
    if (questionLines.length > 1 && resolved.intent !== 'verify') {
      return { intent: resolved.intent, detail: questionLines.join('\n') }
    }
    return resolved
  }
  return resolveBotItemOwnerAction({
    explicitIntent: explicit,
    text: input.questionText || input.fullText
  })
}

export function botItemOwnerActionLabel(
  intent: BotItemOwnerActionKind,
  t: Translate,
  /** A delivery for the owner's acceptance: Accept closes the item. */
  delivery = false
): string {
  if (intent === 'verify' && delivery) {
    return t('bots.items.ownerAction.acceptance', 'Ready for your acceptance')
  }
  return intent === 'verify'
    ? t('bots.items.ownerAction.verify', 'Ready for verification')
    : t('bots.items.ownerAction.decision', 'Decision needed')
}

/** Needs you's groups, in order: what to decide, what to check, then asks whose kind is unknown. */
export const BOT_ITEM_OWNER_ACTION_GROUPS = ['decision', 'verify', 'other'] as const
export type BotItemOwnerActionGroup = (typeof BOT_ITEM_OWNER_ACTION_GROUPS)[number]

export function botItemOwnerActionGroupName(group: BotItemOwnerActionGroup, t: Translate): string {
  switch (group) {
    case 'decision':
      return t('bots.items.ownerAction.group.decide', 'Decide')
    case 'verify':
      return t('bots.items.ownerAction.group.verify', 'Verify')
    case 'other':
      return t('bots.items.ownerAction.group.other', 'Other')
  }
}

/** Rows split into Needs you's groups, in group order and their own order within each; empty
 *  groups are left out. `intentOf` null puts a row in Other. */
export function groupByBotItemOwnerAction<Row>(
  rows: readonly Row[],
  intentOf: (row: Row) => BotItemOwnerActionKind | null
): { group: BotItemOwnerActionGroup; rows: Row[] }[] {
  const byGroup = new Map<BotItemOwnerActionGroup, Row[]>(
    BOT_ITEM_OWNER_ACTION_GROUPS.map((group) => [group, []])
  )
  for (const row of rows) {
    byGroup.get(intentOf(row) ?? 'other')!.push(row)
  }
  return BOT_ITEM_OWNER_ACTION_GROUPS.flatMap((group) => {
    const grouped = byGroup.get(group)!
    return grouped.length > 0 ? [{ group, rows: grouped }] : []
  })
}
