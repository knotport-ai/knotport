import { isMentionPrefix, type TrackedMention } from './tracked-mentions'

export type MentionTrigger = {
  start: number
  end: number
  query: string
}

/** Extract an active `@query` mention trigger immediately preceding `caret`. */
export function extractMentionQuery(
  text: string,
  caret: number,
  picked: readonly TrackedMention<unknown>[] = []
): MentionTrigger | null {
  const before = text.slice(0, caret)
  const atIndex = Math.max(before.lastIndexOf('@'), before.lastIndexOf('\uff20'))
  // A picked name may contain spaces. Its @ stays in the draft, but it
  // no longer starts a search. Editing the token itself drops the tracked range.
  if (atIndex === -1 || picked.some(({ start, end }) => start <= atIndex && atIndex < end)) {
    return null
  }
  if (!isMentionPrefix(before[atIndex - 1])) {
    return null
  }
  const query = before.slice(atIndex + 1)
  if (/[\n\r]/.test(query) || query.length > 48) {
    return null
  }
  return { start: atIndex, end: caret, query }
}

/** Replace the active `@query` span with `@<name> ` and return the next text and caret. */
export function applyMentionReplacement(
  text: string,
  trigger: MentionTrigger,
  name: string
): { text: string; caret: number } {
  const inserted = `@${name} `
  const next = `${text.slice(0, trigger.start)}${inserted}${text.slice(trigger.end)}`
  return { text: next, caret: trigger.start + inserted.length }
}
