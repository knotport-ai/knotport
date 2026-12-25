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
  /** What a button tells the Bot it did: a name, or a choice between names that are written out. */
  | { readonly type: 'action' }

export type KpUiTagSpec = {
  readonly props: Readonly<Record<string, KpUiPropSpec>>
  /** The tags this one only means something inside. */
  readonly slotOf?: readonly string[]
  /** Has no children, so a missing `/>` closes itself. */
  readonly empty?: true
  /** Its body is text up to its own closing tag, such as a diff. */
  readonly raw?: true
}

export const kpUiChoiceSpec = (values: readonly string[]): ChoiceSpec => ({
  type: 'choice',
  values
})
export const kpUiNumberSpec = (min: number, max: number, fallback: number): KpUiNumberSpec => ({
  type: 'number',
  min,
  max,
  fallback
})
export const KP_UI_FLAG = { type: 'flag' } as const
export const KP_UI_VALUE = { type: 'value' } as const
export const KP_UI_CELL = { type: 'cell' } as const
export const KP_UI_ACTION = { type: 'action' } as const
