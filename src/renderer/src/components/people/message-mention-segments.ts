// Pure helper to split a message body into plain text and highlighted `@mention` segments.
import { isMentionPrefix, isMentionSuffix } from '../bots/tracked-mentions'
import type { MessageMentionView } from '../../../../shared/conversations/chat-view'

export type MessageBodySegment =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; text: string; mentionKind: 'bot' | 'person' | 'everyone' }

export type MentionLabelHint = {
  label: string
  kind: 'bot' | 'person'
}

const VALID_PREFIX_RE = /[\s([{"'「『（]/
const VALID_SUFFIX_RE = /[\s.,!?;:)\]}"'，。！？、]/
const SIMPLE_HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,38}/

type ResolvedTarget = {
  lower: string
  length: number
  kind: 'bot' | 'person' | 'everyone'
}

function buildMentionTargets(
  mentions?: readonly MessageMentionView[],
  extraLabels?: readonly MentionLabelHint[]
): ResolvedTarget[] {
  const byLower = new Map<string, ResolvedTarget>()

  const add = (rawLabel: string | undefined, kind: 'bot' | 'person' | 'everyone'): void => {
    const trimmed = rawLabel?.trim()
    if (!trimmed) {
      return
    }
    const lower = trimmed.toLowerCase()
    if (!byLower.has(lower)) {
      byLower.set(lower, { lower, length: trimmed.length, kind })
    }
  }

  for (const mention of mentions ?? []) {
    add(mention.label, mention.kind)
  }
  for (const hint of extraLabels ?? []) {
    add(hint.label, hint.kind)
  }
  add('everyone', 'everyone')

  // Longest-first so multi-word names like "Remember anything" match before shorter prefixes.
  return [...byLower.values()].sort((a, b) => b.length - a.length)
}

function isBoundaryBefore(body: string, index: number): boolean {
  return isMentionPrefix(body[index - 1]) || VALID_PREFIX_RE.test(body[index - 1]!)
}

function isBoundaryAfter(body: string, endIndex: number): boolean {
  return isMentionSuffix(body[endIndex]) || VALID_SUFFIX_RE.test(body[endIndex]!)
}

/**
 * Splits `body` into plain text and `@mention` segments for inline highlighting.
 * Matches explicit `mentions` labels (including multi-word bot/person names),
 * optional conversation member label hints, and `@everyone`.
 */
export function splitMessageBodyWithMentions(
  body: string,
  mentions?: readonly MessageMentionView[],
  extraLabels?: readonly MentionLabelHint[]
): MessageBodySegment[] {
  if (!/[@\uff20]/.test(body)) {
    return [{ kind: 'text', text: body }]
  }

  const targets = buildMentionTargets(mentions, extraLabels)
  const hasUnlabeledMentions = (mentions ?? []).some((m) => !m.label?.trim())
  const lowerBody = body.toLowerCase()
  const segments: MessageBodySegment[] = []

  let cursor = 0
  let i = 0

  while (i < body.length) {
    if ((body[i] !== '@' && body[i] !== '\uff20') || !isBoundaryBefore(body, i)) {
      i += 1
      continue
    }

    let matchedLength = 0
    let matchedKind: 'bot' | 'person' | 'everyone' | null = null

    for (const target of targets) {
      const end = i + 1 + target.length
      if (
        end <= body.length &&
        lowerBody.startsWith(target.lower, i + 1) &&
        isBoundaryAfter(body, end)
      ) {
        matchedLength = 1 + target.length
        matchedKind = target.kind
        break
      }
    }

    // Fallback for mentions whose label was omitted in transit (e.g. `@handle`).
    if (!matchedKind && hasUnlabeledMentions) {
      const handleMatch = SIMPLE_HANDLE_RE.exec(body.slice(i + 1))
      if (handleMatch) {
        const end = i + 1 + handleMatch[0].length
        if (isBoundaryAfter(body, end)) {
          matchedLength = 1 + handleMatch[0].length
          matchedKind = mentions?.[0]?.kind ?? 'person'
        }
      }
    }

    if (matchedKind && matchedLength > 0) {
      if (i > cursor) {
        segments.push({ kind: 'text', text: body.slice(cursor, i) })
      }
      segments.push({
        kind: 'mention',
        text: body.slice(i, i + matchedLength),
        mentionKind: matchedKind
      })
      i += matchedLength
      cursor = i
    } else {
      i += 1
    }
  }

  if (cursor < body.length) {
    segments.push({ kind: 'text', text: body.slice(cursor) })
  }

  return segments.length > 0 ? segments : [{ kind: 'text', text: body }]
}
