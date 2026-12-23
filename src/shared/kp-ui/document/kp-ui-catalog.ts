// The closed set of tags and props a block can use. Colour, size and spacing belong to the app, so
// there is no style, class, URL or event prop to write.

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
export const KP_UI_TEXT_TONES = ['default', 'muted', ...KP_UI_TONES] as const
export const KP_UI_GAPS = ['md', 'sm', 'lg', 'none'] as const
export const KP_UI_SURFACES = ['none', 'tonal'] as const
export const KP_UI_STACK_ALIGNS = ['stretch', 'start', 'center', 'end'] as const
export const KP_UI_ROW_ALIGNS = ['center', 'start', 'end', 'baseline'] as const
export const KP_UI_JUSTIFIES = ['start', 'between', 'end'] as const
export const KP_UI_SIZES = ['md', 'sm', 'lg'] as const
export const KP_UI_WEIGHTS = ['regular', 'medium', 'semibold'] as const
export const KP_UI_CHART_TYPES = ['bar', 'line', 'area', 'donut', 'sparkline'] as const
export type KpUiChartType = (typeof KP_UI_CHART_TYPES)[number]
export const KP_UI_BUTTON_TONES = ['secondary', 'primary', 'quiet', 'danger'] as const
export const KP_UI_TOGGLE_VARIANTS = ['switch', 'check'] as const
export const KP_UI_CHOICE_VARIANTS = ['cards', 'segmented', 'list'] as const

/** The first entry of `values` is what a missing or unknown value falls back to. */
type ChoiceSpec = { readonly type: 'choice'; readonly values: readonly string[] }
export type KpUiNumberSpec = {
  readonly type: 'number'
  readonly min: number
  readonly max: number
  readonly fallback: number
}
export type KpUiPropSpec =
  | ChoiceSpec
  | KpUiNumberSpec
  | { readonly type: 'flag' }
  /** Text or any value, shown or compared as it is. */
  | { readonly type: 'value' }
  /** The name of a state cell. Never computed: which cell a control edits is fixed. */
  | { readonly type: 'cell' }
  /** What a button tells the Bot it did. Never computed either. */
  | { readonly type: 'action' }

const choice = (values: readonly string[]): ChoiceSpec => ({ type: 'choice', values })
const number = (min: number, max: number, fallback: number): KpUiNumberSpec => ({
  type: 'number',
  min,
  max,
  fallback
})
const FLAG = { type: 'flag' } as const
const VALUE = { type: 'value' } as const
const CELL = { type: 'cell' } as const

export const KP_UI_GRID_COLUMNS = number(1, 4, 3)
export const KP_UI_HEADING_LEVEL = number(1, 3, 2)
export const KP_UI_SLIDER_MIN = number(-1e9, 1e9, 0)
export const KP_UI_SLIDER_MAX = number(-1e9, 1e9, 100)
export const KP_UI_SLIDER_STEP = number(1e-4, 1e9, 1)

type TagSpec = {
  readonly props: Readonly<Record<string, KpUiPropSpec>>
  /** The tag this one only means something inside. */
  readonly slotOf?: string
  /** Has no children, so a missing `/>` closes itself. */
  readonly empty?: true
  /** Its body is text up to its own closing tag, such as a diff. */
  readonly raw?: true
}

const CATALOG = {
  Stack: {
    props: {
      gap: choice(KP_UI_GAPS),
      surface: choice(KP_UI_SURFACES),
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
  Grid: { props: { cols: KP_UI_GRID_COLUMNS, gap: choice(KP_UI_GAPS) } },
  Tabs: { props: { bind: CELL, value: VALUE } },
  Accordion: { props: {} },
  Heading: { props: { level: KP_UI_HEADING_LEVEL } },
  Text: {
    props: {
      tone: choice(KP_UI_TEXT_TONES),
      size: choice(KP_UI_SIZES),
      weight: choice(KP_UI_WEIGHTS)
    }
  },
  Metric: {
    empty: true,
    props: { label: VALUE, value: VALUE, delta: VALUE, hint: VALUE, tone: choice(KP_UI_TONES) }
  },
  Badge: { props: { tone: choice(KP_UI_TONES) } },
  Callout: { props: { tone: choice(KP_UI_CALLOUT_TONES), title: VALUE } },
  Table: {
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
  Diff: { raw: true, props: { file: VALUE } },
  Button: {
    props: {
      action: { type: 'action' },
      send: VALUE,
      set: VALUE,
      tone: choice(KP_UI_BUTTON_TONES),
      disabled: FLAG,
      confirm: VALUE
    }
  },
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
      format: VALUE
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
  Tab: { slotOf: 'Tabs', props: { label: VALUE, value: VALUE } },
  Section: { slotOf: 'Accordion', props: { title: VALUE, open: FLAG } },
  Choice: {
    slotOf: 'ChoiceGroup',
    empty: true,
    props: { value: VALUE, label: VALUE, hint: VALUE, badge: VALUE }
  }
} as const satisfies Readonly<Record<string, TagSpec>>

export type KpUiTag = keyof typeof CATALOG

export function isKpUiTag(name: string): name is KpUiTag {
  return Object.hasOwn(CATALOG, name)
}

export function kpUiTagSpec(tag: KpUiTag): TagSpec {
  return CATALOG[tag]
}

/** Every tag takes `when`: exactly false hides it, and anything else shows it. */
export function kpUiPropSpec(tag: KpUiTag, name: string): KpUiPropSpec | undefined {
  if (name === 'when') {
    return VALUE
  }
  const { props }: TagSpec = CATALOG[tag]
  return Object.hasOwn(props, name) ? props[name] : undefined
}

type Alias = readonly [tag: KpUiTag, preset?: Readonly<Record<string, string | number>>]

/** Names written out of habit compile to the tag they mean. */
const ALIASES: ReadonlyMap<string, Alias> = new Map<string, Alias>([
  ['Segmented', ['ChoiceGroup', { variant: 'segmented' }]],
  ['Select', ['ChoiceGroup', { variant: 'list' }]],
  ['RadioGroup', ['ChoiceGroup', { variant: 'list' }]],
  ['Option', ['Choice']],
  ['Checkbox', ['Toggle', { variant: 'check' }]],
  ['Switch', ['Toggle']],
  ['Card', ['Stack', { surface: 'tonal' }]],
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
  ['Input', ['TextInput']],
  ['TextField', ['TextInput']],
  ['Panel', ['Section']],
  ['Item', ['Section']]
])

export function resolveKpUiTag(name: string): Alias | null {
  return isKpUiTag(name) ? [name] : (ALIASES.get(name) ?? null)
}
