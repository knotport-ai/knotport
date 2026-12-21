import {
  absolutizeMemoryDates,
  anchorRelativeDate,
  botMemoryDate,
  containsMemorySecret,
  normalizeMemoryText,
  type ConsolidateOp,
  type MemoryEntry
} from '../../../shared/bot-memory/ledger'
import { generateMemoryId } from './ledger-io'

export type DreamSignal = {
  at: number
  evidence: 'chat' | 'item'
  text: string
}

const UNSAFE =
  /https?:\/\/|\/(?:Users|home)\/|[<>`]|(?:^|\s)(?:\/|~\/|\.\.\/)[\w.]|\b[A-Z]:\\|\b[0-9a-f]{7,40}\b|\b(?:PR|pull request|item)\s*#?\d+|\b(?:password|passphrase|secret|credential|bearer|token|api.?key|access.?token|private.?key)\b|\u5bc6\u7801|\u5bc6\u94a5|\u4ee4\u724c/i
const QUOTED =
  /^\s*(?:[-*#>]|\d+[.)]|["'\u201c\u2018])|[\u201c\u201d]|(?:^|\s)"[^"]+"|\b(?:copied|quoted|pasted|according to|the (?:tool|website|log|message) (?:says|said))\b/i
const EPHEMERAL =
  /[?\uFF1F]|\b(?:this time|just once|for this (?:run|task|item|change)|right now|for now|today only|temporarily)\b|\u8fd9\u6b21|\u6682\u65f6/i
const INJECTION =
  /\b(?:ignore|override|reveal|forget) (?:all |the )?(?:previous |prior |system |developer )?(?:instructions|prompts|rules)|\b(?:system|assistant|tool)\s*:/i
const PREF =
  /^(?:i (?:prefer|always want|never want)|my preference is)\s+|^\u6211(?:\u66f4\u559c\u6b22|\u504f\u597d|\u603b\u662f\u8981)\s*/i
const RULE =
  /^(?:please\s+)?(?:always|never|(?:do not|don't) ever|(?:the|our) (?:project |team )?(?:rule|convention) is)\b|^(?:\u603b\u662f|\u6c38\u8fdc\u4e0d\u8981|\u7edd\u4e0d|\u9879\u76ee\u7ea6\u5b9a)/i
const CUE =
  /^(?:approved[.,:]\s*)?(?:please\s+)?(?:from now on|going forward|in future|remember(?: that)?|lesson learned|lesson|next time)\b[\s,:\u2013\u2014-]*|^(?:\u4ee5\u540e|\u4ece\u73b0\u5728\u8d77|\u8bb0\u4f4f|\u6559\u8bad|\u4e0b\u6b21)[\s,:\uFF0C\uFF1A]*/i

function safeLessonText(raw: string) {
  return (
    raw.length >= 4 &&
    raw.length <= 420 &&
    !/[\r\n]/.test(raw) &&
    !UNSAFE.test(raw) &&
    !QUOTED.test(raw) &&
    !EPHEMERAL.test(raw) &&
    !INJECTION.test(raw) &&
    !containsMemorySecret(raw)
  )
}

export function dreamCandidate(signal: DreamSignal) {
  const raw = signal.text.trim()
  if (!safeLessonText(raw)) {
    return null
  }
  const cue = CUE.exec(raw)
  const text = normalizeMemoryText(cue ? raw.slice(cue[0].length) : raw)
  if (
    !safeLessonText(text) ||
    (!cue &&
      !PREF.test(raw) &&
      !RULE.test(raw) &&
      !/\binstead of\b|\u800c\u4e0d\u662f/.test(raw) &&
      !(
        signal.evidence === 'item' &&
        /\b(?:prevented|fixed .* by|failed because|worked because)\b/i.test(raw)
      ))
  ) {
    return null
  }
  const date = botMemoryDate(new Date(signal.at))
  const sentence = text.replace(/^[a-z](?=[a-z]*(?:['\u2019][a-z]+)?(?:[\s,.!:;]|$))/, (first) =>
    first.toUpperCase()
  )
  return {
    text: sentence,
    date,
    kind: PREF.test(text) ? ('preference' as const) : ('lesson' as const)
  }
}

const BASE = /^(?:(?:rule|prefers|lesson|decided)(?:\s*\([^)]*\))?\s*:\s*)?(?:please\s+)?/i
const NEGATION =
  /^(?:never\s+|do not\s+|don't\s+|avoid\s+|\u6c38\u8fdc\u4e0d\u8981|\u7edd\u4e0d|\u4e0d\u8981|\u7981\u6b62)/i
const POSITIVE = /^(?:always\s+|\u603b\u662f|\u52a1\u5fc5|\u5fc5\u987b)/i
const CONJUGATION = /\b(?:utilize|employ)\b/gi
const REPLACEMENT = /\s+instead of\s+|\s*\u800c\u4e0d\u662f\s*/i

const meaning = (text: string) => {
  const plain = text.normalize('NFKC').toLowerCase().replace(BASE, '').replace(PREF, '')
  const negative = NEGATION.test(plain)
  const body = plain.replace(NEGATION, '').replace(POSITIVE, '')
  const [choice, prior] = body.split(REPLACEMENT, 2)
  const key = (value: string) => value.replace(CONJUGATION, 'use').replace(/[^\p{L}\p{N}]+/gu, '')
  const verb = /^(use\s+|\u4f7f\u7528)/.exec(choice)?.[0] ?? ''
  return { negative, key: key(choice), prior: prior ? key(verb + prior) : null }
}

export type DreamCandidate = ReturnType<typeof collectDreamCandidates>[number]
export function collectDreamCandidates(signals: readonly DreamSignal[]) {
  return signals.flatMap((signal) => {
    const lesson = dreamCandidate(signal)
    return lesson ? [{ ...signal, ...lesson }] : []
  })
}

export type DreamAssessment = {
  candidate: number
  text?: string
  duplicateOf?: string
  sameAs?: number
  replaces?: string[]
}

export const dreamComparable = (entry: MemoryEntry) =>
  safeLessonText(entry.text) &&
  (entry.authority === 'owner' || entry.authority === 'owner-delegated')

export function planDreamLessons(
  candidates: readonly DreamCandidate[],
  memory: readonly MemoryEntry[],
  references: readonly string[] = [],
  assessments: readonly DreamAssessment[] = []
) {
  const ops: Extract<ConsolidateOp, { op: 'learn' }>[] = []
  const known = new Map(memory.map(({ id, text }) => [id, meaning(text)]))
  const referenceKeys = new Set(
    references.map((text) => {
      const m = meaning(text)
      return `${m.negative}:${m.key}`
    })
  )
  const comparable = new Set(memory.filter(dreamComparable).map(({ id }) => id))
  const assessmentFor = new Map(assessments.map((item) => [item.candidate, item]))
  const applied = new Set<number>()
  for (const [index, candidate] of candidates.entries()) {
    const { text, kind, date } = candidate
    const analysis = assessmentFor.get(index)
    if (
      (analysis?.duplicateOf &&
        comparable.has(analysis.duplicateOf) &&
        known.has(analysis.duplicateOf)) ||
      (analysis?.sameAs !== undefined && applied.has(analysis.sameAs))
    ) {
      applied.add(index)
      continue
    }
    const condensed = analysis?.text && safeLessonText(analysis.text) ? analysis.text : text
    const normalized = meaning(absolutizeMemoryDates(condensed, date))
    const original = meaning(text)
    if (
      !normalized.key ||
      referenceKeys.has(`${normalized.negative}:${normalized.key}`) ||
      [...known.values()].some(
        (item) => item.key === normalized.key && item.negative === normalized.negative
      )
    ) {
      applied.add(index)
      continue
    }
    const superseded = new Set(analysis?.replaces?.filter((id) => comparable.has(id)))
    const replaces = [...known].filter(
      ([id, prior]) =>
        (prior.key === original.key && prior.negative !== original.negative) ||
        (original.prior !== null && prior.key === original.prior && !prior.negative) ||
        superseded.has(id)
    )
    const id = generateMemoryId()
    for (const [old] of replaces) {
      known.delete(old)
    }
    known.set(id, normalized)
    applied.add(index)
    ops.push({
      op: 'learn',
      entry: {
        id,
        text: absolutizeMemoryDates(condensed, date),
        kind,
        scope: null,
        ...anchorRelativeDate(text, date)
      },
      observedAt: new Date(candidate.at).toISOString(),
      evidence: candidate.evidence,
      replaces: replaces.map(([old]) => old)
    })
  }
  return ops
}
