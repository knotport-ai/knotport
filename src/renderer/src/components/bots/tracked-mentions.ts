// Pure tracked-range mention state and occurrence-safe disambiguation helpers shared across
// 1:1 DM, Private Mode, and Unified Group chat composers.
import type { BotId, MessageMentionView } from '../../../../shared/conversations/chat-view'

export type TrackedMention<M> = {
  mention: M
  /** Inserted token text without trailing space, e.g. `@Ask me anything`. */
  token: string
  /** Inclusive start offset in the composer draft. */
  start: number
  /** Exclusive end offset in the composer draft. */
  end: number
}

export function isMentionPrefix(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    /[\s([{\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3001\u3002\u300c\u300e\uff08\uff0c\uff01\uff1f\uff1a\uff1b]/u.test(
      ch
    )
  )
}

export function isMentionSuffix(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    /[\s.,!?:;)\]}\u3001\u3002\u300d\u300f\uff09\uff0c\uff01\uff1f\uff1a\uff1b]/u.test(ch)
  )
}

/** Finds the next boundary-valid index of `@<label>` in `lowerText`, or -1 if absent. */
export function findBoundaryMentionIndex(
  lowerText: string,
  labelLower: string,
  fromIndex = 0
): number {
  const token = `@${labelLower}`
  const normalized = lowerText.replace(/\uff20/g, '@')
  let pos = Math.max(0, fromIndex)
  while (pos <= lowerText.length - token.length) {
    const idx = normalized.indexOf(token, pos)
    if (idx === -1) {
      return -1
    }
    const before = idx > 0 ? lowerText[idx - 1] : undefined
    const after = lowerText[idx + token.length]
    if (isMentionPrefix(before) && isMentionSuffix(after)) {
      return idx
    }
    pos = idx + 1
  }
  return -1
}

/** Counts how many boundary-valid occurrences of `@<label>` appear in `text`. */
export function countMentionLabelOccurrences(text: string, label: string): number {
  const normalized = label.trim().toLowerCase()
  if (!normalized) {
    return 0
  }
  const lower = text.toLowerCase()
  let count = 0
  let pos = 0
  while (pos < lower.length) {
    const idx = findBoundaryMentionIndex(lower, normalized, pos)
    if (idx === -1) {
      break
    }
    count += 1
    pos = idx + normalized.length + 1
  }
  return count
}

/**
 * Reconciles tracked mention ranges across a text edit:
 * - ranges completely before the edit stay intact;
 * - ranges completely after the edit shift by length delta;
 * - any range touched/overlapped/deleted by the edit is dropped immediately.
 */
export function reconcileTrackedMentionsOnEdit<M>(
  prevText: string,
  nextText: string,
  tracked: readonly TrackedMention<M>[]
): TrackedMention<M>[] {
  if (tracked.length === 0) {
    return []
  }
  if (prevText === nextText) {
    return tracked.filter((entry) => nextText.slice(entry.start, entry.end) === entry.token)
  }

  let prefix = 0
  const minLen = Math.min(prevText.length, nextText.length)
  while (prefix < minLen && prevText[prefix] === nextText[prefix]) {
    prefix += 1
  }

  let prevEnd = prevText.length
  let nextEnd = nextText.length
  while (prevEnd > prefix && nextEnd > prefix && prevText[prevEnd - 1] === nextText[nextEnd - 1]) {
    prevEnd -= 1
    nextEnd -= 1
  }

  const delta = nextText.length - prevText.length
  const kept: TrackedMention<M>[] = []
  for (const entry of tracked) {
    if (entry.end <= prefix) {
      if (nextText.slice(entry.start, entry.end) === entry.token) {
        kept.push(entry)
      }
      continue
    }
    if (entry.start >= prevEnd) {
      const start = entry.start + delta
      const end = entry.end + delta
      if (start >= 0 && end <= nextText.length && nextText.slice(start, end) === entry.token) {
        kept.push({ ...entry, start, end })
      }
    }
  }
  return kept
}

/** Records a newly picked mention (or `@everyone` expansion) at `triggerStart` after reconciling existing ranges. */
export function recordTrackedMentionsOnPick<M>(args: {
  prevText: string
  nextText: string
  triggerStart: number
  insertedName: string
  added: readonly M[]
  existing: readonly TrackedMention<M>[]
}): TrackedMention<M>[] {
  const reconciled = reconcileTrackedMentionsOnEdit(args.prevText, args.nextText, args.existing)
  const token = `@${args.insertedName}`
  const start = args.triggerStart
  const end = start + token.length
  if (args.nextText.slice(start, end) !== token) {
    return reconciled
  }
  const appended = args.added.map((mention) => ({ mention, token, start, end }))
  return [...reconciled, ...appended]
}

/**
 * Selects valid mentions from tracked ranges (when available) or from a flat pending list
 * bounded strictly by the number of `@<label>` occurrences in `trimmed`.
 * When multiple pending mentions share the same label and exceed the occurrence count in `trimmed`,
 * only the most recently selected mention(s) up to the occurrence count survive.
 */
export function selectBoundedPendingMentions<M extends { label?: string }>(args: {
  trimmed: string
  pendingMentions: readonly M[]
  trackedMentions?: readonly TrackedMention<M>[]
  rawDraft?: string
}): M[] {
  if (args.trackedMentions && args.rawDraft !== undefined) {
    const surviving: M[] = []
    for (const entry of args.trackedMentions) {
      if (args.rawDraft.slice(entry.start, entry.end) === entry.token) {
        surviving.push(entry.mention)
      }
    }
    return surviving
  }

  // Group indices by normalized label so excess stale picks for a label never double-trigger.
  const indicesByLabel = new Map<string, number[]>()
  const unlabeledIndices = new Set<number>()
  args.pendingMentions.forEach((mention, index) => {
    const label = mention.label?.trim().toLowerCase()
    if (!label) {
      unlabeledIndices.add(index)
      return
    }
    const bucket = indicesByLabel.get(label)
    if (bucket) {
      bucket.push(index)
    } else {
      indicesByLabel.set(label, [index])
    }
  })

  const allowedIndices = new Set<number>(unlabeledIndices)
  for (const [label, indices] of indicesByLabel) {
    const occurrences = countMentionLabelOccurrences(args.trimmed, label)
    if (occurrences <= 0) {
      continue
    }
    // Keep only the most recent picks up to the actual number of `@<label>` tokens in the text.
    const kept = indices.slice(-occurrences)
    for (const idx of kept) {
      allowedIndices.add(idx)
    }
  }

  return args.pendingMentions.filter((_m, index) => allowedIndices.has(index))
}

/** Starts a draft with a bot's mention, tracked as if picked, before anything already written. */
export function prependBotMention(
  { botId, name, words }: { botId: BotId; name: string; words?: string },
  draft: string,
  existing: readonly TrackedMention<MessageMentionView>[]
): { text: string; tracked: TrackedMention<MessageMentionView>[] } {
  const text = `@${name} ${[words, draft].filter(Boolean).join('\n')}`
  return {
    text,
    tracked: recordTrackedMentionsOnPick<MessageMentionView>({
      prevText: draft,
      nextText: text,
      triggerStart: 0,
      insertedName: name,
      added: [{ kind: 'bot', botId, label: name }],
      existing
    })
  }
}
