// Reads the lists and records a figure is given. Whatever does not fit is left out, never thrown.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import {
  isKpUiList,
  isKpUiLiteral,
  isKpUiRecord,
  type KpUiRecord,
  type KpUiValue
} from '../expression/kp-ui-expression'
import { resolveKpUiChoice } from '../document/kp-ui-choice-words'
import { KP_UI_PAINTS, type KpUiPaint } from '../document/kp-ui-drawing-catalog'

export function readList(value: KpUiValue | undefined): readonly KpUiValue[] {
  return value !== undefined && isKpUiList(value) ? value.slice(0, KP_UI_LIMITS.arrayItems) : []
}

export function readRecords(value: KpUiValue | undefined): readonly KpUiRecord[] {
  return readList(value).filter(isKpUiRecord)
}

/** The first of `names` the record has a printable value for. */
export function readWords(record: KpUiRecord, ...names: readonly string[]): string | null {
  for (const name of names) {
    const value = record[name]
    if (value !== undefined && value !== null && isKpUiLiteral(value) && value !== '') {
      return String(value)
    }
  }
  return null
}

export function readFinite(value: KpUiValue | undefined): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

/** Two numbers that differ, in the order they were given. */
export function readInterval(value: KpUiValue | undefined): readonly [number, number] | null {
  const numbers = readList(value)
    .map(readFinite)
    .filter((number) => number !== null)
  const first = numbers.at(0)
  const last = numbers.at(-1)
  return first !== undefined && last !== undefined && first !== last ? [first, last] : null
}

export function readPaint(value: KpUiValue | undefined): KpUiPaint | null {
  return typeof value === 'string' ? (resolveKpUiChoice(KP_UI_PAINTS, value) ?? null) : null
}

/** A record's `id`, or a name for it that no other record has. */
export function readId(record: KpUiRecord, index: number): string {
  return readWords(record, 'id', 'value') ?? `${index}`
}

export type KpUiStatus = 'ok' | 'bad' | 'run' | 'wait' | 'na'

const STATUS_WORDS: Readonly<Record<KpUiStatus, readonly string[]>> = {
  ok: ['ok', 'done', 'pass', 'passed', 'success', 'yes', 'true', 'ready'],
  bad: ['bad', 'fail', 'failed', 'error', 'blocked', 'danger', 'no', 'false'],
  run: ['run', 'running', 'doing', 'active', 'progress', 'warning', 'warn'],
  wait: ['wait', 'waiting', 'todo', 'pending', 'planned', 'next'],
  na: ['na', 'n/a', 'none', 'skip', '-', '']
}

/** The state a word stands for; null for any other text. */
export function readStatus(value: KpUiValue | undefined): KpUiStatus | null {
  const word = value === undefined || value === null ? '' : String(value).trim().toLowerCase()
  for (const status of ['ok', 'bad', 'run', 'wait', 'na'] as const) {
    if (STATUS_WORDS[status].includes(word)) {
      return status
    }
  }
  return null
}
