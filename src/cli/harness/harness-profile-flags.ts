import {
  HARNESS_ISOLATION_REASONS,
  HARNESS_PACING_MODES,
  HARNESS_PROFILES,
  isHarnessIsolationReason,
  isHarnessPacing,
  isHarnessProfile,
  type HarnessIsolationReason,
  type HarnessPacing,
  type HarnessProfile
} from '../../shared/harness/harness-profile'
import {
  getOptionalStringFlag,
  getPresentStringFlag,
  getRepeatedStringFlag,
  invalidFlagValueError
} from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

type Flags = Map<string, string | boolean>

const DURATION_UNIT_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000
}

/** Parse a positive millisecond count or human duration (`30s`, `15m`, `1h30m`, `500ms`) into ms. */
export function parseDurationMs(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return null
  }
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed)
    return Number.isSafeInteger(ms) && ms > 0 ? ms : null
  }
  const tokenPattern = /(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)/gi
  let cursor = 0
  let total = 0
  for (const match of trimmed.matchAll(tokenPattern)) {
    const index = match.index ?? -1
    if (index < cursor || trimmed.slice(cursor, index).trim().length > 0) {
      return null
    }
    const amount = Number(match[1])
    const unit = match[2]?.toLowerCase()
    const factor = unit ? DURATION_UNIT_MS[unit] : undefined
    if (!Number.isFinite(amount) || factor === undefined) {
      return null
    }
    total += amount * factor
    cursor = index + match[0].length
  }
  if (cursor === 0 || trimmed.slice(cursor).trim().length > 0) {
    return null
  }
  const ms = Math.round(total)
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null
}

/** `--time-budget <duration|ms>`, or undefined when absent. */
export function readTimeBudgetMsFlag(flags: Flags): number | undefined {
  const raw = getPresentStringFlag(flags, 'time-budget')
  if (raw === undefined) {
    return undefined
  }
  const ms = parseDurationMs(raw)
  if (ms === null) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --time-budget "${raw}". Pass milliseconds (e.g. 90000) or a duration (e.g. 30s, 15m, 1h30m).`
    )
  }
  return ms
}

/** `--pacing <quick|thorough>`, or undefined when absent. */
export function readPacingFlag(flags: Flags): HarnessPacing | undefined {
  const value = getPresentStringFlag(flags, 'pacing')
  if (value === undefined) {
    return undefined
  }
  if (!isHarnessPacing(value)) {
    throw invalidFlagValueError(
      `--pacing must be one of ${HARNESS_PACING_MODES.join(', ')}.`,
      HARNESS_PACING_MODES
    )
  }
  return value
}

/** `--done-means <text>`, or undefined when absent. */
export function readDoneMeansFlag(flags: Flags): string | undefined {
  const value = getPresentStringFlag(flags, 'done-means')
  if (value === undefined) {
    return undefined
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new RuntimeClientError('invalid_argument', 'Missing value for --done-means')
  }
  return trimmed
}

/** Repeatable `--check <cmd>`, or undefined when absent. */
export function readCheckFlags(flags: Flags): string[] | undefined {
  if (!flags.has('check')) {
    return undefined
  }
  const entries = getRepeatedStringFlag(flags, 'check').map((entry) => entry.trim())
  if (entries.length === 0 || entries.some((entry) => entry.length === 0)) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--check requires a non-empty command or criterion.'
    )
  }
  return entries
}

/** `--force-retry` paired with `--reason <text>`. */
export function readForceRetryFlags(
  flags: Flags
): { forceRetry: true; forceRetryReason: string } | undefined {
  const forceRetry = flags.has('force-retry')
  const rawReason = getPresentStringFlag(flags, 'reason')
  const reason = rawReason?.trim()
  if (forceRetry) {
    if (!reason) {
      throw new RuntimeClientError('invalid_argument', '--force-retry requires --reason <text>.')
    }
    return { forceRetry: true, forceRetryReason: reason }
  }
  if (flags.has('reason')) {
    throw new RuntimeClientError('invalid_argument', '--reason requires --force-retry.')
  }
  return undefined
}

/** `--harness-profile <frontier-native|guided>`, or null when absent. */
export function readHarnessProfileFlag(flags: Flags): HarnessProfile | null {
  const value = getOptionalStringFlag(flags, 'harness-profile')
  if (value === undefined) {
    return null
  }
  if (!isHarnessProfile(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--harness-profile must be one of ${HARNESS_PROFILES.join(', ')}.`
    )
  }
  return value
}

/** `--isolation <filesystem|backend|context|verification>`, or null when absent. */
export function readIsolationFlag(flags: Flags): HarnessIsolationReason | null {
  const value = getOptionalStringFlag(flags, 'isolation')
  if (value === undefined) {
    return null
  }
  if (!isHarnessIsolationReason(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--isolation must be one of ${HARNESS_ISOLATION_REASONS.join(', ')}.`
    )
  }
  return value
}
