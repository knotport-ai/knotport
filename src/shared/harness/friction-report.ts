// Unattended harness friction reporting contracts shared between the runtime store, RPC layer and CLI.
// Reports are append-only telemetry for prompt and harness audits and never block an active task.

import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { HarnessProfile } from './harness-profile'

export const FRICTION_KINDS = [
  'prompt-contradiction',
  'tool-overlap',
  'missing-signal',
  'truncated-output',
  'unnecessary-step',
  'false-refusal',
  'other'
] as const

export type FrictionKind = (typeof FRICTION_KINDS)[number]

const FRICTION_KIND_SET: ReadonlySet<string> = new Set(FRICTION_KINDS)

export function isFrictionKind(value: string): value is FrictionKind {
  return FRICTION_KIND_SET.has(value)
}

export const FrictionKindSchema = lazyZodSchema(() => z.enum(FRICTION_KINDS))

export const FRICTION_SEVERITIES = ['blocked', 'slowed', 'noticed'] as const

export type FrictionSeverity = (typeof FRICTION_SEVERITIES)[number]

const FRICTION_SEVERITY_SET: ReadonlySet<string> = new Set(FRICTION_SEVERITIES)

export function isFrictionSeverity(value: string): value is FrictionSeverity {
  return FRICTION_SEVERITY_SET.has(value)
}

export const FRICTION_LIST_DEFAULT_LIMIT = 50
export const FRICTION_LIST_MAX_LIMIT = 500
export const FRICTION_WHERE_MAX_LENGTH = 2048
export const FRICTION_NOTE_MAX_LENGTH = 8192
/** Longer labels are cut, never refused: a report must not fail on how it is classified. */
export const FRICTION_KIND_RAW_MAX_LENGTH = 40

export type NormalizedFrictionKind = {
  kind: FrictionKind
  /** The label as given when it is not exactly the canonical kind; audits cluster these. */
  kindRaw: string | null
}

/** Accept any label: a known category (any case, `_` or spaces for `-`) becomes canonical,
 *  anything else is `other` with the label kept. */
export function normalizeFrictionKind(raw: string | null | undefined): NormalizedFrictionKind {
  const label = (raw ?? '').replace(/\p{Cc}+/gu, ' ').trim()
  const kindRaw = label.length > 0 ? label.slice(0, FRICTION_KIND_RAW_MAX_LENGTH).trim() : null
  const slug = label.toLowerCase().replace(/[\s_]+/g, '-')
  if (isFrictionKind(slug)) {
    return { kind: slug, kindRaw: kindRaw === slug ? null : kindRaw }
  }
  return { kind: 'other', kindRaw }
}

const SEVERITY_ALIASES: Readonly<Record<string, FrictionSeverity>> = {
  blocking: 'blocked',
  blocker: 'blocked',
  critical: 'blocked',
  high: 'blocked',
  slow: 'slowed',
  medium: 'slowed',
  moderate: 'slowed',
  low: 'noticed',
  minor: 'noticed',
  info: 'noticed'
}

/** Map a severity word onto the three levels; an unknown word records no severity rather than failing. */
export function normalizeFrictionSeverity(raw: string | null | undefined): FrictionSeverity | null {
  const word = (raw ?? '').trim().toLowerCase()
  if (isFrictionSeverity(word)) {
    return word
  }
  return SEVERITY_ALIASES[word] ?? null
}

export type FrictionReportRecord = {
  id: string
  /** Canonical UTC ISO 8601 timestamp (`YYYY-MM-DDTHH:MM:SS.SSSZ`). */
  created_at: string
  kind: FrictionKind
  kindRaw: string | null
  severity: FrictionSeverity | null
  /** Empty when the reporter named no place. */
  where_ref: string
  note: string
  task_id: string | null
  dispatch_id: string | null
  agent: string | null
  harness_profile: HarnessProfile | null
}

export type FrictionReportResult = {
  report: FrictionReportRecord
}

export type FrictionListResult = {
  reports: FrictionReportRecord[]
  count: number
  hasMore: boolean
  nextCursor: string | null
}

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000
}

const RELATIVE_DURATION_RE = /^(\d+)([smhdw])$/i
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/i

/** Parse `--since <iso|duration>` into a canonical UTC ISO 8601 timestamp, or null when malformed. */
export function parseFrictionSince(raw: string, nowMs: number = Date.now()): string | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return null
  }
  const durationMatch = RELATIVE_DURATION_RE.exec(trimmed)
  if (durationMatch) {
    const amount = Number(durationMatch[1])
    const unit = DURATION_UNITS_MS[durationMatch[2].toLowerCase()]
    if (!Number.isSafeInteger(amount) || amount <= 0 || unit === undefined) {
      return null
    }
    const cutoff = nowMs - amount * unit
    return Number.isFinite(cutoff) ? new Date(cutoff).toISOString() : null
  }
  if (!ISO_TIMESTAMP_RE.test(trimmed)) {
    return null
  }
  // Treat a bare YYYY-MM-DD or space-separated UTC timestamp consistently without local-TZ drift.
  const normalized = trimmed.includes(' ') ? trimmed.replace(' ', 'T') : trimmed
  const withZone =
    normalized.length === 10
      ? `${normalized}T00:00:00.000Z`
      : /(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)
        ? normalized
        : `${normalized}Z`
  const parsed = Date.parse(withZone)
  if (!Number.isFinite(parsed)) {
    return null
  }
  // Reject calendar rollovers such as 2026-02-31.
  const expectedDatePrefix = normalized.slice(0, 10)
  const parsedDate = new Date(parsed)
  if (
    !/[+-]\d{2}:\d{2}$/.test(normalized) &&
    parsedDate.toISOString().slice(0, 10) !== expectedDatePrefix
  ) {
    return null
  }
  return parsedDate.toISOString()
}

export function formatInvalidFrictionSinceMessage(raw: string): string {
  return `Invalid --since "${raw}". Use an ISO 8601 timestamp (for example 2026-12-18T00:00:00Z) or a duration (for example 30m, 12h, 7d, 2w).`
}

export type FrictionCursor = {
  createdAt: string
  id: string
}

const CURSOR_SEPARATOR = '|'

export function encodeFrictionCursor(createdAt: string, id: string): string {
  return `${createdAt}${CURSOR_SEPARATOR}${id}`
}

export function decodeFrictionCursor(cursor: string): FrictionCursor | null {
  const splitAt = cursor.indexOf(CURSOR_SEPARATOR)
  if (splitAt <= 0 || splitAt >= cursor.length - 1) {
    return null
  }
  const createdAt = cursor.slice(0, splitAt)
  const id = cursor.slice(splitAt + 1)
  const canonical = parseFrictionSince(createdAt)
  if (!canonical || id.length === 0 || id.includes(CURSOR_SEPARATOR)) {
    return null
  }
  return { createdAt: canonical, id }
}
