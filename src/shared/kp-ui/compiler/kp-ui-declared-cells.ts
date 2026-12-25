import { KP_UI_LIMITS } from '../kp-ui-limits'
import {
  isKpUiList,
  isKpUiLiteral,
  isKpUiRecord,
  type KpUiLiteral
} from '../expression/kp-ui-expression'
import { evaluateKpUiExpression } from '../expression/kp-ui-expression-evaluator'
import { EMPTY_KP_UI_SCOPE } from '../expression/kp-ui-scope'
import type { KpUiTag } from '../document/kp-ui-catalog'
import { isKpUiCellName, type KpUiProp, type KpUiStateCell } from '../document/kp-ui-document'

type Attributes = readonly (readonly [string, KpUiProp | undefined])[]

/** `id="seats" value={10}` means the same as `seats={10}`. */
function namedCell(attributes: Attributes): Attributes | null {
  const given = new Map(attributes)
  const name = given.get('id') ?? given.get('name')
  return given.size === 2 && given.has('value') && typeof name === 'string'
    ? [[name, given.get('value')]]
    : null
}

/** What picking the first option of a row of options would hold. */
function firstOption(options: KpUiProp | undefined): KpUiLiteral {
  if (options === undefined || isKpUiLiteral(options)) {
    return null
  }
  const list = evaluateKpUiExpression(options.$, EMPTY_KP_UI_SCOPE)
  const [first = null] = isKpUiList(list) ? list : []
  const value = isKpUiRecord(first) ? (first.value ?? null) : first
  return isKpUiLiteral(value) ? value : null
}

/** The state cells one block's source has declared so far. */
export class KpUiDeclaredCells {
  private readonly declared = new Map<string, KpUiStateCell>()
  private readonly defaults = new Map<string, KpUiLiteral>()

  get hasState(): boolean {
    return this.declared.size > 0
  }

  clear(): void {
    this.declared.clear()
    this.defaults.clear()
  }

  list(): KpUiStateCell[] {
    const defaults = [...this.defaults].filter(([name]) => !this.declared.has(name))
    return [
      ...this.declared.values(),
      ...defaults.map(([name, value]): KpUiStateCell => [name, 'df', value])
    ]
  }

  /** Reads a State tag's attributes as cells, and answers the names that could not be one. */
  declareState(attributes: Attributes): string[] {
    const dropped: string[] = []
    for (const [name, prop] of namedCell(attributes) ?? attributes) {
      const full = !this.declared.has(name) && this.declared.size >= KP_UI_LIMITS.stateCells
      if (prop === undefined || full || !isKpUiCellName(name)) {
        dropped.push(name)
        continue
      }
      this.declared.set(name, isKpUiLiteral(prop) ? [name, 'in', prop] : [name, 'fx', prop.$])
    }
    return dropped
  }

  /** A control that names a cell also gives it a value, for when no State declares it. */
  declareDefault(
    tag: KpUiTag,
    props: Readonly<Record<string, KpUiProp>>,
    tabsCell: KpUiProp | undefined
  ): void {
    const { bind, value, min } = props
    const written = value !== undefined && isKpUiLiteral(value) ? value : null
    const lowest = typeof min === 'number' ? min : 0
    if (tag === 'Slider') {
      this.setDefault(bind, typeof written === 'number' ? written : lowest)
    } else if (tag === 'Toggle' || (tag === 'Checkbox' && value === undefined)) {
      this.setDefault(bind, written === true)
    } else if (tag === 'TextInput' || (tag === 'Input' && props.type !== 'number')) {
      this.setDefault(bind, written === null ? '' : String(written))
    } else if (tag === 'Input') {
      this.setDefault(bind, typeof written === 'number' ? written : lowest)
    } else if (tag === 'Timer') {
      this.setDefault(bind, 'idle')
    } else if (tag === 'Select') {
      this.setDefault(bind, written ?? firstOption(props.options))
    } else if (tag === 'Tabs' || tag === 'ChoiceGroup') {
      const row = props.variant === 'segmented' || props.variant === 'pills'
      this.setDefault(bind, written ?? (row ? firstOption(props.options) : null))
    } else if (tag === 'Tab') {
      // The first tab shows until another is picked.
      const first = value ?? props.label ?? null
      this.setDefault(tabsCell, isKpUiLiteral(first) ? first : null)
    }
  }

  private setDefault(cell: KpUiProp | undefined, value: KpUiLiteral): void {
    const full = this.defaults.size >= KP_UI_LIMITS.stateCells
    if (typeof cell === 'string' && value !== null && !full && !this.defaults.has(cell)) {
      this.defaults.set(cell, value)
    }
  }
}
