// The one instruction an envoy ends each response with. Total and strict: anything but exactly one
// well-formed block is `invalid`, and text outside the block never leaves the host.

export type DiscussionDirective =
  | {
      kind: 'reply'
      text: string
      final: boolean
      /** The conclusion commits an owner to something, so both owners approve it first. */
      needsApproval: boolean
    }
  | { kind: 'consult'; to: string; question: string }
  | { kind: 'ask_owner'; question: string }
  | { kind: 'invalid' }

export const DISCUSSION_CONCLUSION_MAX_CHARS = 600
const MAX_RESPONSE_CHARS = 64_000
const MAX_QUESTION_CHARS = 4_000
const MAX_NAME_CHARS = 200

const TAG_PATTERN = /<\/?\s*discussion_[a-z_]*\b[^>]*>/gi
const BLOCK_PATTERN =
  /<discussion_(reply|consult|ask_owner)((?:\s+[a-z]+\s*=\s*"[^"<>]*")*)\s*>([\s\S]*?)<\/discussion_\1\s*>/i
const ATTRIBUTE_PATTERN = /([a-z]+)\s*=\s*"([^"]*)"/gi

const INVALID: DiscussionDirective = { kind: 'invalid' }

function attributesOf(raw: string): Map<string, string> | null {
  const attributes = new Map<string, string>()
  for (const [, name, value] of raw.matchAll(ATTRIBUTE_PATTERN)) {
    const key = name!.toLowerCase()
    if (attributes.has(key)) {
      return null
    }
    attributes.set(key, value!.trim())
  }
  return attributes
}

export function parseDiscussionDirective(response: string): DiscussionDirective {
  if (response.length > MAX_RESPONSE_CHARS) {
    return INVALID
  }
  // An opening and a closing tag, and no other: this refuses duplicated and nested blocks alike.
  if ((response.match(TAG_PATTERN) ?? []).length !== 2) {
    return INVALID
  }
  const block = BLOCK_PATTERN.exec(response)
  const attributes = block && attributesOf(block[2]!)
  const text = block?.[3]!.trim()
  if (!block || !attributes || !text) {
    return INVALID
  }
  switch (block[1]!.toLowerCase()) {
    case 'reply': {
      const final = attributes.get('final')?.toLowerCase() ?? 'false'
      const approval = attributes.get('approval')?.toLowerCase()
      const known = Number(attributes.has('final')) + Number(approval !== undefined)
      return attributes.size > known ||
        (final !== 'true' && final !== 'false') ||
        // Only a conclusion can be approved.
        (approval !== undefined && (approval !== 'required' || final !== 'true'))
        ? INVALID
        : {
            kind: 'reply',
            text,
            final: final === 'true',
            needsApproval: approval === 'required'
          }
    }
    case 'consult': {
      const to = attributes.get('to')
      return !to ||
        attributes.size !== 1 ||
        to.length > MAX_NAME_CHARS ||
        text.length > MAX_QUESTION_CHARS
        ? INVALID
        : { kind: 'consult', to, question: text }
    }
    default:
      return attributes.size > 0 || text.length > MAX_QUESTION_CHARS
        ? INVALID
        : { kind: 'ask_owner', question: text }
  }
}

/** A response without a usable block, as plain text for the peer: its broken tags go, its words stay. */
export function discussionPlainText(response: string): string {
  return response.replace(TAG_PATTERN, '').trim()
}

/** Ends an over-long turn at its last whole sentence, or its last word when no sentence fits. */
export function truncateAtSentence(text: string, max: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) {
    return trimmed
  }
  const head = trimmed.slice(0, max)
  let end = 0
  for (const match of head.matchAll(/[.!?](?=\s)|[\u3002\uff01\uff1f]|\n/g)) {
    end = match.index + (match[0] === '\n' ? 0 : match[0].length)
  }
  if (end >= max / 3) {
    return head.slice(0, end).trim()
  }
  const space = head.slice(0, max - 1).search(/\s\S*$/)
  const cut = head.slice(0, space > max / 3 ? space : max - 1)
  // Never half of a surrogate pair.
  return `${cut.replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}
