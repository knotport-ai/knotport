import type { KpUiElementNode } from '../document/kp-ui-document'
import { readKpUiProp, readKpUiText } from '../document/kp-ui-props'
import { formatKpUiDate, readKpUiDay } from '../expression/kp-ui-date-format'
import type { KpUiValue } from '../expression/kp-ui-expression'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { kpUiTicks, printKpUiTick, type KpUiInterval, type KpUiTick } from './kp-ui-axis'
import {
  readFinite,
  readId,
  readRecords,
  readStatus,
  readWords,
  type KpUiStatus
} from './kp-ui-record-reading'

export type KpUiTrack = {
  readonly id: string
  readonly label: string
  readonly owner: string | null
  readonly from: number
  readonly to: number
  /** How much of it is finished, from 0 to 1. */
  readonly done: number
  readonly end: string
  readonly items: readonly { status: KpUiStatus; text: string; when: string | null }[]
}
export type KpUiTimelineData = {
  readonly span: KpUiInterval
  readonly ticks: readonly KpUiTick[]
  readonly today: number | null
  readonly tracks: readonly KpUiTrack[]
  readonly milestones: readonly { readonly at: number; readonly label: string }[]
}

const DAY_STEPS = [1, 2, 7, 14, 28, 56, 91, 182, 364]

export function readKpUiTimeline(node: KpUiElementNode, scope: KpUiScope): KpUiTimelineData {
  const start = readKpUiText(node, 'start', scope) ?? ''
  const first = readKpUiDay(start)
  const pattern = readKpUiText(node, 'format', scope) ?? 'M/D'
  /** Days after `start`, from a number or a date. */
  const position = (value: KpUiValue | undefined): number | null => {
    const day = typeof value === 'string' ? readKpUiDay(value) : null
    return day !== null && first !== null ? day - first : readFinite(value)
  }
  const print = (at: number): string =>
    (first === null ? null : formatKpUiDate(start, at, pattern)) ?? printKpUiTick(at, null)
  const tracks = readRecords(readKpUiProp(node, 'tracks', scope))
    .slice(0, 24)
    .flatMap((track, index): KpUiTrack[] => {
      const from = position(track.from ?? track.start)
      const to = position(track.to ?? track.end)
      return from === null || to === null
        ? []
        : [
            {
              id: readId(track, index),
              label: readWords(track, 'label', 'title', 'name') ?? '',
              owner: readWords(track, 'owner', 'sub'),
              from,
              to: Math.max(from, to),
              done: Math.min(1, Math.max(0, readFinite(track.done) ?? 0)),
              end: print(to),
              items: readRecords(track.items).map((item) => ({
                status: readStatus(item.status ?? item.state) ?? 'wait',
                text: readWords(item, 'text', 'label', 'title') ?? '',
                when: readWords(item, 'when', 'date')
              }))
            }
          ]
    })
  const milestones = readRecords(readKpUiProp(node, 'milestones', scope)).flatMap((stone) => {
    const at = position(stone.at ?? stone.date ?? stone.day)
    return at === null ? [] : [{ at, label: readWords(stone, 'label', 'title', 'name') ?? '' }]
  })
  const today = position(readKpUiProp(node, 'today', scope))
  const used = [
    ...tracks.flatMap(({ from, to }) => [from, to]),
    ...milestones.map(({ at }) => at),
    ...(today === null ? [] : [today])
  ]
  const low = Math.min(...used, 0)
  const high = used.length > 0 ? Math.max(...used) : 1
  // Room after the last bar for its date.
  const span: KpUiInterval = [low, high + Math.max(1, (high - low) * 0.12)]
  const step = DAY_STEPS.find((days) => (span[1] - span[0]) / days <= 7) ?? 364
  const days =
    first === null
      ? kpUiTicks(span, 6)
      : Array.from(
          { length: Math.min(12, Math.floor((span[1] - low) / step) + 1) },
          (_, index) => low + index * step
        )
  return { span, today, tracks, milestones, ticks: days.map((at) => ({ at, label: print(at) })) }
}
