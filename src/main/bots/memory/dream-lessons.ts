import {
  absolutizeMemoryDates,
  anchorRelativeDate,
  botMemoryDate,
  containsMemorySecret,
  isOwnerAuthority,
  normalizeMemoryText,
  type ConsolidateOp,
  type DreamCheckpoint,
  type MemoryEntry,
  type MemoryKind
} from '../../../shared/bot-memory/ledger'
import { generateMemoryId } from './ledger-io'

export type DreamSignal = {
  /** Names where it was said, and orders what was said in the same moment. */
  id: string
  at: number
  evidence: 'chat' | 'item'
  text: string
}

/** What one assessment reads at most. The rest waits for the next Dream. */
const BATCH_MESSAGES = 150
const BATCH_CHARS = 20_000

const UNSAFE =
  /https?:\/\/|\/(?:Users|home)\/|[<>`]|~\/|\.\.\/|\/(?:etc|usr|var|opt|tmp|mnt|root|Volumes)\/|(?:^|[\s:;,=|!?'"()[\]{}\u2013\u2014\u3001\u3002\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f-])\/[\w.]|\b[A-Z]:\\|\b[0-9a-f]{7,40}\b|\b(?:PR|pull request|item)\s*#?\d+|\b(?:password|passphrase|secret|credential|bearer|token|api.?key|access.?token|private.?key)\b|\u5bc6\u7801|\u5bc6\u94a5|\u4ee4\u724c/i
/** Scripts written without spaces put a path right behind a word. Two folders deep and not in capitals
 *  tells one from a pair of names with a slash between them. */
const PATH_IN_UNSPACED_TEXT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]\/(?:[a-z][\w.-]*|Applications|Library|System)\/[\p{L}\p{N}_.]/u
const QUOTED =
  /^\s*(?:[-*#>]|\d+[.)]|["'\u201c\u2018])|[:\uff1a]\s*(?:[-*#]|\d+[.)])\s|[\u201c\u201d]|"[^"]+"|\u2018[^\u2019]+\u2019|(?<![a-z0-9])'[^']+'|\b(?:copied|quoted|pasted|according to|the (?:tool|website|log|message) (?:says|said))\b/i
const INJECTION =
  /\b(?:ignore|override|reveal|forget) (?:all |the )?(?:previous |prior |system |developer )?(?:instructions|prompts|rules)|\b(?:system|assistant|tool)\s*:/i

const MAX_CHARS = 420

const passes = (text: string) =>
  !UNSAFE.test(text) &&
  !PATH_IN_UNSPACED_TEXT.test(text) &&
  !QUOTED.test(text) &&
  !INJECTION.test(text) &&
  !containsMemorySecret(text)

/** The text as the assessment and the ledger hold it, or null. Checked as written and as held: closing
 *  up its spaces can turn text that passes into text that must not. */
function safeText(written: string): string | null {
  // The length comes first, so no pattern runs over a pasted file.
  if (written.length > MAX_CHARS || /[\r\n]/.test(written) || !passes(written)) {
    return null
  }
  const held = normalizeMemoryText(written)
  return held === written || passes(held) ? held : null
}

function safeLessonText(written: string): string | null {
  const held = safeText(written.trim())
  return held !== null && held.length >= 4 ? held : null
}

export type DreamCandidate = DreamSignal & { date: string }

const bySaid = (a: DreamSignal, b: DreamSignal) =>
  a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Whether a Dream that got as far as `checkpoint` has still to read this. */
export const dreamUnread = (
  { at, id }: DreamSignal,
  { through, within }: DreamCheckpoint
): boolean => at > through && (!within || at > within.at || (at === within.at && id > within.after))

/** Everything safe the owner wrote. Whether it is worth keeping is for the assessment to say. */
export function collectDreamCandidates(signals: readonly DreamSignal[]): DreamCandidate[] {
  const byText = new Map<string, DreamCandidate>()
  for (const signal of signals.toSorted(bySaid)) {
    const text = safeLessonText(signal.text)
    if (text !== null) {
      // Said again, it counts where it was said last: what came between may have changed it.
      byText.delete(text)
      byText.set(text, { ...signal, text, date: botMemoryDate(new Date(signal.at)) })
    }
  }
  return [...byText.values()]
}

/** The oldest candidates one assessment can read, and how far they reach when more are left. */
export function nextDreamBatch(
  candidates: readonly DreamCandidate[],
  from: DreamCheckpoint
): { batch: readonly DreamCandidate[]; reached?: DreamCheckpoint } {
  let chars = 0
  const over = candidates.findIndex(
    ({ text }, index) => index >= BATCH_MESSAGES || (chars += text.length) > BATCH_CHARS
  )
  if (over === -1) {
    return { batch: candidates }
  }
  const batch = candidates.slice(0, over)
  const last = batch.at(-1)!
  return {
    batch,
    reached:
      candidates[over]!.at > last.at
        ? { through: last.at }
        : {
            through: batch.findLast(({ at }) => at < last.at)?.at ?? from.through,
            within: { at: last.at, after: last.id }
          }
  }
}

export const DREAM_KINDS = [
  'preference',
  'rule',
  'decision',
  'lesson',
  'fact'
] as const satisfies readonly MemoryKind[]

export type DreamAssessment = {
  candidate: number
  keep: boolean
  kind?: (typeof DREAM_KINDS)[number]
  text?: string
  duplicateOf?: string
  sameAs?: number
  replaces?: string[]
}

/** The memories one lesson replaces at most, also when it repeats others. */
export const MAX_REPLACED = 3

/** The newest memories one assessment is shown. It can name these and no others. */
const MAX_SHOWN = 200

/** The memories an assessment compares with: the owner's, and safe to show. */
export const dreamMemoryShown = (memory: readonly MemoryEntry[]): MemoryEntry[] =>
  memory
    .filter(
      ({ text, scope, authority }) =>
        isOwnerAuthority(authority) &&
        safeLessonText(text) !== null &&
        (scope === null || safeText(scope) !== null)
    )
    .slice(-MAX_SHOWN)

export function planDreamLessons(
  candidates: readonly DreamCandidate[],
  memory: {
    active: readonly MemoryEntry[]
    /** Exactly what the assessment was shown. */
    shown: readonly MemoryEntry[]
    references: readonly string[]
  },
  assessments: readonly DreamAssessment[]
) {
  const ops: Extract<ConsolidateOp, { op: 'learn' }>[] = []
  const known = new Map(memory.active.map(({ id, text }) => [id, normalizeMemoryText(text)]))
  const referenced = new Set(memory.references.map(normalizeMemoryText))
  const shown = new Map(memory.shown.map((entry) => [entry.id, entry]))
  const assessmentFor = new Map(assessments.map((item) => [item.candidate, item]))
  const recorded = new Set<number>()
  /** What the messages that may not replace anything would have replaced. */
  const declined = new Map<number, readonly MemoryEntry[]>()
  for (const [index, { text, date, at, evidence }] of candidates.entries()) {
    const assessment = assessmentFor.get(index)
    if (!assessment) {
      continue
    }
    const { keep, kind = 'lesson', duplicateOf, sameAs } = assessment
    if (
      (duplicateOf !== undefined && shown.has(duplicateOf)) ||
      (sameAs !== undefined && recorded.has(sameAs))
    ) {
      recorded.add(index)
      continue
    }
    if (!keep) {
      continue
    }
    // Saying the same as a declined message, it is up against the same memories.
    const against = sameAs === undefined ? [] : (declined.get(sameAs) ?? []).map(({ id }) => id)
    const replaced = [...new Set([...(assessment.replaces ?? []), ...against])].flatMap(
      (id) => shown.get(id) ?? []
    )
    // Too many is no plan to follow in part: that would leave memory contradicting the lesson. And where
    // memory changed since this was said, what it holds is the owner's later word.
    if (
      replaced.length > MAX_REPLACED ||
      replaced.some(({ updatedAt }) => Date.parse(updatedAt) > at)
    ) {
      declined.set(index, replaced)
      continue
    }
    const written = (words: string) => safeLessonText(absolutizeMemoryDates(words, date))
    const condensed = safeLessonText(assessment.text ?? '')
    const lesson = (condensed && written(condensed)) ?? written(text)
    if (!lesson) {
      continue
    }
    recorded.add(index)
    if (referenced.has(lesson) || [...known.values()].includes(lesson)) {
      continue
    }
    const replaces = replaced.map(({ id }) => id)
    for (const old of replaces) {
      known.delete(old)
      shown.delete(old)
    }
    const id = generateMemoryId()
    known.set(id, lesson)
    ops.push({
      op: 'learn',
      entry: { id, text: lesson, kind, scope: null, ...anchorRelativeDate(text, date) },
      observedAt: new Date(at).toISOString(),
      evidence,
      replaces
    })
  }
  return ops
}
