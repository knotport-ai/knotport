// The offline report: past alerts of one profile put through the rules, each with only what was known
// before its day. It opens every database read-only and keeps nothing. What it hands back is totals:
// neither a name nor anything of when the owner sleeps or works.
import {
  replayAttention,
  type AttentionReplay
} from '../../../../src/shared/attention/attention-replay'
import { ATTENTION_SETTINGS_DEFAULTS } from '../../../../src/shared/attention/attention-settings'
import { computeRhythmProfile } from '../../../../src/shared/attention/rhythm-model'
import {
  RHYTHM_LIMITS,
  type RhythmMoment,
  type RhythmProfile,
  type RhythmSignals
} from '../../../../src/shared/attention/rhythm-profile'
import { zoneOffsetMinutes } from '../../../../src/shared/attention/zoned-clock'
import { readAlertHistory } from '../../../../src/main/attention/alert-history'
import {
  readRhythmPage,
  readSource,
  type RhythmCursors,
  type RhythmSignal,
  type RhythmSignalKind,
  type RhythmSourceFiles
} from '../../../../src/main/attention/rhythm-sources'
import { readDecisionWaits, readFinishedTurns } from './attention-report-sources'

const DAY_MS = 24 * 60 * 60_000

export type AttentionReport = {
  replay: AttentionReplay
  decisions: ReturnType<typeof readDecisionWaits>
}

function readSignals(
  files: RhythmSourceFiles,
  goals: string,
  since: number
): readonly RhythmSignal[] {
  const readAll = (db: Parameters<typeof readRhythmPage>[1]): RhythmSignal[] => {
    const signals: RhythmSignal[] = []
    let cursors: RhythmCursors = {}
    for (let more = true; more;) {
      const page = readRhythmPage(files, db, cursors, since)
      signals.push(...page.signals)
      cursors = page.cursors
      more = page.more
    }
    return signals
  }
  return (readSource(goals, readAll) ?? readAll(null)).toSorted((a, b) => a.at - b.at)
}

export function attentionReport(input: {
  files: RhythmSourceFiles
  /** The goals database, whose briefings and feedback count too. */
  goals: string
  timeZone: string
  days: number
  now: number
}): AttentionReport {
  const { files, goals, timeZone, days, now } = input
  const since = now - days * DAY_MS
  const signals = readSignals(files, goals, since - RHYTHM_LIMITS.windowDays * DAY_MS)
  const momentsOf = (kind: RhythmSignalKind, before: number): RhythmMoment[] =>
    signals
      .filter((signal) => signal.kind === kind && signal.at < before)
      .map(({ at }) => ({ at, offset: zoneOffsetMinutes(timeZone, at) }))
  const profileBefore = (at: number): RhythmProfile => {
    const known: RhythmSignals = {
      active: momentsOf('active', at),
      decided: momentsOf('decided', at),
      asked: momentsOf('asked', at),
      answeredSoon: momentsOf('answered_soon', at)
    }
    return computeRhythmProfile({ signals: known, timeZone, now: at })
  }
  const byDay = new Map<number, RhythmProfile>()
  const span = { since, until: now }
  const alerts = [
    ...(readSource(goals, (db) => readAlertHistory(files, db, span, timeZone)) ??
      readAlertHistory(files, null, span, timeZone)),
    ...readFinishedTurns(files.journal, span)
  ].toSorted((a, b) => a.at - b.at)
  return {
    replay: replayAttention({
      alerts,
      ...span,
      timeZone,
      settings: ATTENTION_SETTINGS_DEFAULTS,
      profileAt: (at) => {
        const day = Math.floor((at - since) / DAY_MS)
        const known = byDay.get(day) ?? profileBefore(since + day * DAY_MS)
        byDay.set(day, known)
        return known
      },
      active: signals.filter(({ kind }) => kind === 'active').map(({ at }) => at)
    }),
    decisions: readDecisionWaits(files.orchestration, span)
  }
}
