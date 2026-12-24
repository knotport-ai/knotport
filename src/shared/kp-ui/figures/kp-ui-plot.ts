import type { KpUiElementNode } from '../document/kp-ui-document'
import type { KpUiPaint } from '../document/kp-ui-drawing-catalog'
import { readKpUiProp, readKpUiText } from '../document/kp-ui-props'
import { isKpUiList, isKpUiRecord, type KpUiValue } from '../expression/kp-ui-expression'
import type { KpUiScope } from '../expression/kp-ui-scope'
import {
  kpUiTicks,
  kpUiValueInterval,
  printKpUiTick,
  type KpUiInterval,
  type KpUiTick
} from './kp-ui-axis'
import {
  readFinite,
  readId,
  readInterval,
  readList,
  readPaint,
  readRecords,
  readWords
} from './kp-ui-record-reading'

export type KpUiPoint2 = readonly [x: number, y: number]
export type KpUiPlotSeries = {
  readonly id: string
  readonly label: string | null
  readonly tone: KpUiPaint
  readonly points: readonly KpUiPoint2[]
  readonly area: boolean
  readonly dash: boolean
  readonly dim: boolean
}
export type KpUiPlotData = {
  readonly x: KpUiInterval
  readonly y: KpUiInterval
  readonly xticks: readonly KpUiTick[]
  readonly yticks: readonly KpUiTick[]
  readonly series: readonly KpUiPlotSeries[]
  readonly marks: readonly { x: number; y: number; label: string | null; tone: KpUiPaint }[]
  readonly notes: readonly { x: number; label: string }[]
}

/** The order colours are given out in, so neighbours always differ. */
const SERIES_TONES: readonly KpUiPaint[] = ['accent', 'blue', 'green', 'amber', 'violet', 'pink']

/** `[x, y]`, `{ x, y }`, or a bare value that stands at its position in the list. */
export function readKpUiPoints(value: KpUiValue | undefined): KpUiPoint2[] {
  return readList(value).flatMap((entry, index): KpUiPoint2[] => {
    const pair = isKpUiList(entry)
      ? [entry[0], entry[1]]
      : isKpUiRecord(entry)
        ? [entry.x ?? index, entry.y ?? entry.value]
        : [index, entry]
    const x = readFinite(pair[0])
    const y = readFinite(pair[1])
    return x === null || y === null ? [] : [[x, y]]
  })
}

function spread(values: readonly number[]): KpUiInterval {
  const low = Math.min(...values)
  const high = Math.max(...values)
  return values.length > 0 && low !== high ? [low, high] : [0, 1]
}

/**
 * At most seven of the names, evenly picked, each standing at its own position. The first stands at
 * 0, or where the axis starts when there is exactly one name for each of its whole steps.
 */
function namedTicks(names: readonly KpUiValue[], [from, to]: KpUiInterval): KpUiTick[] {
  const every = Math.ceil(names.length / 7)
  const first = Number.isInteger(from) && names.length === to - from + 1 ? from : 0
  return names.flatMap((name, index) => {
    const at = first + index
    return index % every === 0 && at >= from && at <= to ? [{ at, label: String(name ?? '') }] : []
  })
}

export function readKpUiPlot(node: KpUiElementNode, scope: KpUiScope): KpUiPlotData {
  const list = (name: string) => readRecords(readKpUiProp(node, name, scope))
  const unit = (name: string) => readKpUiText(node, name, scope)
  const series = list('series')
    .slice(0, 12)
    .map((record, index): KpUiPlotSeries => {
      const tone = readPaint(record.tone) ?? SERIES_TONES[index % SERIES_TONES.length] ?? 'accent'
      return {
        id: readId(record, index),
        label: readWords(record, 'label', 'name'),
        tone,
        points: readKpUiPoints(record.points ?? record.data ?? record.values),
        area: record.area === true,
        dash: record.dash === true,
        dim: record.dim === true
      }
    })
  const points = series.flatMap((one) => one.points)
  const names = readList(readKpUiProp(node, 'xlabels', scope))
  const x =
    readInterval(readKpUiProp(node, 'x', scope)) ??
    (names.length > 1 ? [0, names.length - 1] : spread(points.map(([at]) => at)))
  const y =
    readInterval(readKpUiProp(node, 'y', scope)) ??
    kpUiValueInterval(points.map(([, value]) => value))
  const ticks = (interval: KpUiInterval, parts: number, name: string): KpUiTick[] =>
    kpUiTicks(interval, parts).map((at) => ({ at, label: printKpUiTick(at, unit(name)) }))
  return {
    x,
    y,
    xticks: names.length > 0 ? namedTicks(names, x) : ticks(x, 6, 'xunit'),
    yticks: ticks(y, 4, 'yunit'),
    series,
    marks: list('marks').flatMap((mark) => {
      const at = readFinite(mark.x)
      const value = readFinite(mark.y)
      return at === null || value === null
        ? []
        : [
            {
              x: at,
              y: value,
              label: readWords(mark, 'label'),
              tone: readPaint(mark.tone) ?? 'accent'
            }
          ]
    }),
    notes: list('notes').flatMap((note) => {
      const at = readFinite(note.x)
      return at === null ? [] : [{ x: at, label: readWords(note, 'label') ?? '' }]
    })
  }
}
