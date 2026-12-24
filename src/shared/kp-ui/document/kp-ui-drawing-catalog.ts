// Tags that draw: free shapes on a Canvas, and the figures the app lays out by itself.
import {
  KP_UI_CELL as CELL,
  KP_UI_FLAG as FLAG,
  KP_UI_VALUE as VALUE,
  kpUiChoiceSpec,
  kpUiNumberSpec,
  type KpUiPropSpec,
  type KpUiTagSpec
} from './kp-ui-prop-specs'

/** Every colour a drawing can name. The app decides what each looks like in its themes. */
export const KP_UI_PAINTS = [
  'ink',
  'muted',
  'faint',
  'line',
  'surface',
  'control',
  'canvas',
  'accent',
  'neutral',
  'success',
  'warning',
  'danger',
  'info',
  'blue',
  'green',
  'amber',
  'violet',
  'pink',
  'none'
] as const
export type KpUiPaint = (typeof KP_UI_PAINTS)[number]

export const KP_UI_TEXT_ANCHORS = ['start', 'middle', 'end'] as const
/** A figure's height in pixels at the full width of the chat column. */
export const KP_UI_FIGURE_HEIGHT = kpUiNumberSpec(60, 640, 260)
export const KP_UI_STROKE_WIDTH = kpUiNumberSpec(0, 24, 2)
export const KP_UI_OPACITY = kpUiNumberSpec(0, 1, 1)
export const KP_UI_FONT_SIZE = kpUiNumberSpec(9, 40, 12)
const COORDINATE = kpUiNumberSpec(-1e12, 1e12, 0)

const PAINT: Readonly<Record<string, KpUiPropSpec>> = {
  fill: VALUE,
  stroke: VALUE,
  tone: VALUE,
  width: KP_UI_STROKE_WIDTH,
  dash: FLAG,
  opacity: KP_UI_OPACITY
}

function shape(...coordinates: string[]): KpUiTagSpec {
  return {
    empty: true,
    props: { ...PAINT, ...Object.fromEntries(coordinates.map((name) => [name, COORDINATE])) }
  }
}

export const KP_UI_DRAWING_TAGS = {
  Canvas: { props: { x: VALUE, y: VALUE, height: KP_UI_FIGURE_HEIGHT, label: VALUE } },
  Line: shape('x1', 'y1', 'x2', 'y2'),
  Arrow: shape('x1', 'y1', 'x2', 'y2'),
  Circle: shape('x', 'y', 'r'),
  Rect: shape('x', 'y', 'w', 'h', 'r'),
  Arc: shape('x', 'y', 'r', 'from', 'to'),
  Curve: { empty: true, props: { ...PAINT, points: VALUE, closed: FLAG } },
  Handle: {
    empty: true,
    props: { x: COORDINATE, y: COORDINATE, set: VALUE, label: VALUE, tone: VALUE }
  },
  Plot: {
    empty: true,
    props: {
      x: VALUE,
      y: VALUE,
      height: KP_UI_FIGURE_HEIGHT,
      series: VALUE,
      marks: VALUE,
      notes: VALUE,
      xlabels: VALUE,
      xunit: VALUE,
      yunit: VALUE,
      scrub: CELL,
      label: VALUE
    }
  },
  Donut: {
    empty: true,
    props: { parts: VALUE, bind: CELL, center: VALUE, sub: VALUE, label: VALUE }
  },
  Flow: {
    empty: true,
    props: { lanes: VALUE, nodes: VALUE, edges: VALUE, active: VALUE, bind: CELL, label: VALUE }
  },
  Matrix: {
    empty: true,
    props: { cols: VALUE, rows: VALUE, bind: CELL, focus: VALUE, label: VALUE }
  },
  Timeline: {
    empty: true,
    props: {
      start: VALUE,
      today: VALUE,
      tracks: VALUE,
      milestones: VALUE,
      bind: CELL,
      format: VALUE,
      label: VALUE
    }
  },
  Meter: {
    empty: true,
    props: {
      value: kpUiNumberSpec(0, 1e12, 0),
      max: kpUiNumberSpec(1e-9, 1e12, 100),
      tone: VALUE,
      label: VALUE
    }
  },
  Icon: {
    empty: true,
    props: { name: VALUE, tone: VALUE, size: kpUiChoiceSpec(['md', 'sm', 'lg']) }
  }
} as const satisfies Readonly<Record<string, KpUiTagSpec>>
