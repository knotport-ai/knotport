import { KP_UI_LIMITS } from '../kp-ui-limits'
import { isKpUiLiteral, type KpUiLiteral } from '../expression/kp-ui-expression'
import type { KpUiTag } from '../document/kp-ui-catalog'
import { isKpUiCellName, type KpUiProp, type KpUiStateCell } from '../document/kp-ui-document'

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

  /** Reads a State tag's attributes as cells, and answers how many could not be one. */
  declareState(attributes: readonly (readonly [string, KpUiProp | undefined])[]): number {
    let dropped = 0
    for (const [name, prop] of attributes) {
      const full = !this.declared.has(name) && this.declared.size >= KP_UI_LIMITS.stateCells
      if (prop === undefined || full || !isKpUiCellName(name)) {
        dropped += 1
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
    if (tag === 'Slider') {
      const lowest = typeof min === 'number' ? min : 0
      this.setDefault(bind, typeof written === 'number' ? written : lowest)
    } else if (tag === 'Toggle') {
      this.setDefault(bind, written === true)
    } else if (tag === 'TextInput') {
      this.setDefault(bind, written === null ? '' : String(written))
    } else if (tag === 'Tabs' || tag === 'ChoiceGroup') {
      this.setDefault(bind, written)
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
