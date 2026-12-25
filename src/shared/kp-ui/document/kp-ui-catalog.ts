// The closed set of tags and props a block can use. Colour, size and spacing belong to the app, so
// there is no style, class, URL or event prop to write.
import { KP_UI_DRAWING_TAGS, KP_UI_TEXT_ANCHORS } from './kp-ui-drawing-catalog'
import { KP_UI_PLACE_TAGS } from './kp-ui-place-catalog'
import {
  KP_UI_ACTION as ACTION,
  KP_UI_CELL as CELL,
  KP_UI_FLAG as FLAG,
  KP_UI_VALUE as VALUE,
  kpUiChoiceSpec as choice,
  kpUiNumberSpec as number,
  type KpUiPropSpec,
  type KpUiTagSpec
} from './kp-ui-prop-specs'

export const KP_UI_TONES = ['neutral', 'accent', 'success', 'warning', 'danger', 'info'] as const
export type KpUiTone = (typeof KP_UI_TONES)[number]
export const KP_UI_CALLOUT_TONES = [
  'info',
  'success',
  'warning',
  'danger',
  'neutral',
  'accent'
] as const
export const KP_UI_TEXT_TONES = [
  'default',
  'muted',
  ...KP_UI_TONES,
  'blue',
  'green',
  'amber',
  'violet',
  'pink'
] as const
export const KP_UI_GAPS = ['md', 'sm', 'lg', 'none'] as const
export const KP_UI_SURFACES = ['none', 'tonal'] as const
export const KP_UI_STACK_ALIGNS = ['stretch', 'start', 'center', 'end'] as const
export const KP_UI_ROW_ALIGNS = ['center', 'start', 'end', 'baseline'] as const
export const KP_UI_JUSTIFIES = ['start', 'between', 'center', 'end'] as const
export const KP_UI_SIZES = ['md', 'sm', 'lg'] as const
export const KP_UI_WEIGHTS = ['regular', 'medium', 'semibold'] as const
export const KP_UI_CHART_TYPES = ['bar', 'line', 'area', 'donut', 'sparkline'] as const
export type KpUiChartType = (typeof KP_UI_CHART_TYPES)[number]
export const KP_UI_BUTTON_TONES = ['secondary', 'primary', 'quiet', 'danger'] as const
export const KP_UI_TOGGLE_VARIANTS = ['switch', 'check'] as const
export const KP_UI_CHOICE_VARIANTS = ['cards', 'segmented', 'list', 'pills'] as const
export const KP_UI_INPUT_TYPES = ['text', 'number'] as const

export const KP_UI_GRID_COLUMNS = number(1, 6, 3)
export const KP_UI_DIFF_FROM = number(0, 1e7, 1)
export const KP_UI_HEADING_LEVEL = number(1, 3, 2)
export const KP_UI_SLIDER_MIN = number(-1e9, 1e9, 0)
export const KP_UI_SLIDER_MAX = number(-1e9, 1e9, 100)
export const KP_UI_SLIDER_STEP = number(1e-4, 1e9, 1)

const CATALOG = {
  Stack: {
    props: {
      gap: choice(KP_UI_GAPS),
      surface: choice(KP_UI_SURFACES),
      tone: choice(KP_UI_TONES),
      align: choice(KP_UI_STACK_ALIGNS)
    }
  },
  Row: {
    props: {
      gap: choice(KP_UI_GAPS),
      align: choice(KP_UI_ROW_ALIGNS),
      justify: choice(KP_UI_JUSTIFIES),
      wrap: FLAG
    }
  },
  Grid: { props: { cols: VALUE, gap: choice(KP_UI_GAPS), align: choice(KP_UI_STACK_ALIGNS) } },
  Tabs: { props: { bind: CELL, value: VALUE } },
  Accordion: { props: {} },
  Heading: { props: { level: KP_UI_HEADING_LEVEL, tone: choice(KP_UI_TEXT_TONES) } },
  /** On a Canvas it stands at `x`, `y`. */
  Text: {
    props: {
      x: VALUE,
      y: VALUE,
      anchor: choice(KP_UI_TEXT_ANCHORS),
      tone: choice(KP_UI_TEXT_TONES),
      size: choice(KP_UI_SIZES),
      weight: choice(KP_UI_WEIGHTS)
    }
  },
  Metric: {
    empty: true,
    props: {
      label: VALUE,
      value: VALUE,
      unit: VALUE,
      delta: VALUE,
      hint: VALUE,
      tone: choice(KP_UI_TONES)
    }
  },
  Badge: { props: { tone: choice(KP_UI_TONES) } },
  Callout: { props: { tone: choice(KP_UI_CALLOUT_TONES), title: VALUE } },
  /** Its body is a Markdown table, whose cells may hold a Badge or a Meter. */
  Table: {
    raw: true,
    props: { data: VALUE, columns: VALUE, filter: VALUE, highlight: VALUE, dense: FLAG }
  },
  Chart: {
    props: {
      type: choice(KP_UI_CHART_TYPES),
      data: VALUE,
      x: VALUE,
      y: VALUE,
      format: VALUE,
      height: choice(KP_UI_SIZES),
      highlight: VALUE,
      title: VALUE
    }
  },
  Diff: { raw: true, props: { file: VALUE, from: KP_UI_DIFF_FROM } },
  Button: {
    props: {
      action: ACTION,
      send: VALUE,
      set: VALUE,
      tone: choice(KP_UI_BUTTON_TONES),
      disabled: FLAG,
      confirm: VALUE,
      icon: VALUE,
      /** Text put on the clipboard here, without telling the Bot. */
      copy: VALUE
    }
  },
  /** Content that is pressed as a whole, such as a card that is one of several. */
  Press: { props: { set: VALUE, action: ACTION, send: VALUE, on: FLAG, label: VALUE } },
  Disclose: { props: { open: FLAG } },
  Formula: { props: {} },
  If: { props: { test: VALUE } },
  Each: { props: { of: VALUE, as: CELL } },
  Toggle: {
    empty: true,
    props: {
      bind: CELL,
      label: VALUE,
      value: FLAG,
      variant: choice(KP_UI_TOGGLE_VARIANTS),
      hint: VALUE
    }
  },
  Slider: {
    empty: true,
    props: {
      bind: CELL,
      label: VALUE,
      min: KP_UI_SLIDER_MIN,
      max: KP_UI_SLIDER_MAX,
      step: KP_UI_SLIDER_STEP,
      value: VALUE,
      format: VALUE,
      show: VALUE
    }
  },
  TextInput: {
    empty: true,
    props: { bind: CELL, label: VALUE, placeholder: VALUE, value: VALUE, multiline: FLAG }
  },
  ChoiceGroup: {
    props: {
      bind: CELL,
      variant: choice(KP_UI_CHOICE_VARIANTS),
      multiple: FLAG,
      value: VALUE,
      options: VALUE,
      label: VALUE
    }
  },
  /** A cell that is true, or a list that holds `value`; or `checked` shown and `set` on a press. */
  Checkbox: {
    empty: true,
    props: { bind: CELL, value: VALUE, checked: VALUE, set: VALUE, label: VALUE, hint: VALUE }
  },
  Input: {
    empty: true,
    props: {
      bind: CELL,
      type: choice(KP_UI_INPUT_TYPES),
      label: VALUE,
      placeholder: VALUE,
      value: VALUE,
      min: VALUE,
      max: VALUE,
      step: VALUE,
      unit: VALUE
    }
  },
  Select: {
    props: { bind: CELL, options: VALUE, value: VALUE, label: VALUE, placeholder: VALUE }
  },
  /** Counts down from `seconds`, or up without them. `bind` holds idle, running, paused or done. */
  Timer: { empty: true, props: { seconds: VALUE, label: VALUE, bind: CELL, autostart: FLAG } },
  /** Cards side by side that scroll; with `of`, one card for each item, picked into `bind`. */
  Carousel: {
    props: { of: VALUE, as: CELL, bind: CELL, size: choice(KP_UI_SIZES), label: VALUE }
  },
  ...KP_UI_DRAWING_TAGS,
  ...KP_UI_PLACE_TAGS,
  Tab: { slotOf: ['Tabs'], props: { label: VALUE, value: VALUE } },
  Section: { slotOf: ['Accordion'], props: { title: VALUE, open: FLAG } },
  Choice: {
    slotOf: ['ChoiceGroup', 'Select'],
    empty: true,
    props: { value: VALUE, label: VALUE, hint: VALUE, badge: VALUE }
  }
} as const satisfies Readonly<Record<string, KpUiTagSpec>>

export type KpUiTag = keyof typeof CATALOG

/** Every tag a block can draw, without State and Let, which only declare. */
export const KP_UI_TAG_NAMES: readonly KpUiTag[] = Object.keys(CATALOG).filter(isKpUiTag)

export function isKpUiTag(name: string): name is KpUiTag {
  return Object.hasOwn(CATALOG, name)
}

export function kpUiTagSpec(tag: KpUiTag): KpUiTagSpec {
  return CATALOG[tag]
}

/** Every tag takes `when`: exactly false hides it, and anything else shows it. */
export function kpUiPropSpec(tag: KpUiTag, name: string): KpUiPropSpec | undefined {
  if (name === 'when') {
    return VALUE
  }
  const { props }: KpUiTagSpec = CATALOG[tag]
  return Object.hasOwn(props, name) ? props[name] : undefined
}

type Alias = readonly [tag: KpUiTag, preset?: Readonly<Record<string, string | number>>]

/** Names written out of habit compile to the tag they mean. */
const ALIASES: ReadonlyMap<string, Alias> = new Map<string, Alias>([
  ['Segmented', ['ChoiceGroup', { variant: 'segmented' }]],
  ['Pills', ['ChoiceGroup', { variant: 'pills' }]],
  ['RadioGroup', ['ChoiceGroup', { variant: 'list' }]],
  ['Dropdown', ['Select']],
  ['Option', ['Choice']],
  ['Switch', ['Toggle']],
  ['Countdown', ['Timer']],
  ['Stopwatch', ['Timer']],
  ['Gallery', ['Carousel']],
  // A model that reaches for an address gets a search; the address itself is never read.
  ['Image', ['SearchImage']],
  ['Photo', ['SearchImage']],
  ['Marker', ['MapMarker']],
  ['Pin', ['MapMarker']],
  ['Card', ['Stack', { surface: 'tonal' }]],
  ['Surface', ['Stack', { surface: 'tonal' }]],
  ['Box', ['Stack']],
  ['Column', ['Stack']],
  ['Col', ['Stack']],
  ['VStack', ['Stack']],
  ['HStack', ['Row']],
  ['Flex', ['Row']],
  ['H1', ['Heading', { level: 1 }]],
  ['H2', ['Heading', { level: 2 }]],
  ['H3', ['Heading', { level: 3 }]],
  ['Title', ['Heading']],
  ['Stat', ['Metric']],
  ['Tag', ['Badge']],
  ['Alert', ['Callout']],
  ['Note', ['Callout']],
  ['TextField', ['TextInput']],
  ['NumberInput', ['Input', { type: 'number' }]],
  ['Panel', ['Section']],
  ['Item', ['Section']]
])

export function resolveKpUiTag(name: string): Alias | null {
  return isKpUiTag(name) ? [name] : (ALIASES.get(name) ?? null)
}
